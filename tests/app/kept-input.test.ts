// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { emptyCashbookRowInput, listCashbookTabs } from '@core/ledger'
import type { CashbookRowInput } from '@core/ledger'
import type { Voucher, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import { activeFieldName, alertTexts, clickRow, fieldIn, focusField, focusNewRow, isDraftRow, leaveTable, newRow, press, rowContaining, tableRows, typeComposing, typeText } from './cashbookInput'
import { click, clickableByName, compact, editYearFile, mountApp, storageWithLedgers, textOf } from './mountApp'
import { FIX, FROM_LABEL, NEXT, OPERATOR_LABEL, fieldByLabel, startEditing, writeProcedures } from './procedures'
import { yearFolderOf } from './support'
import { enterLine, slipCount } from './transferPage'

enableAutoUnmount(afterEach)

// 打ちかけの値・絞り込み・入力途中の行が、画面の移動・取り消し・全角の数字と重なったときの動き（要件定義.md 4章・5章）
const NOW = (): Date => new Date('2027-05-10T09:30:00+09:00')
const OFFICE_NAME = '架空の事業所'
const YEAR = 2027
const FOLDER = yearFolderOf(OFFICE_NAME, YEAR)
const VOUCHER_ID = 'v_aaaaaaaaaaa1'

async function openApp(page: string, prepare: (storage: LedgerStorage) => Promise<void> = async () => {}) {
  const storage = await storageWithLedgers([{ name: OFFICE_NAME, filing: 'blue', year: YEAR }])
  await prepare(storage)
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  await goTo(mounted.wrapper, page)
  return mounted
}

async function goTo(wrapper: VueWrapper, page: string): Promise<void> {
  await click(clickableByName(wrapper.get('nav'), page))
}

function byLabel(wrapper: VueWrapper, label: string): Omit<DOMWrapper<HTMLInputElement>, 'exists'> {
  return wrapper.get<HTMLInputElement>(`main [aria-label="${label}"]`)
}

// 現金と消耗品費の、1行だけの伝票（kind を渡さなければ出納帳）を足す
function withVoucher(options: { isDraft: boolean; hasSubAccount: boolean; kind?: 'cashbook' | 'transfer' }): (storage: LedgerStorage) => Promise<void> {
  return (storage) =>
    editYearFile(storage, FOLDER, YEAR, (year): YearFile => {
      const accountOf = (name: string) => {
        const found = year.accounts.find((account) => account.name === name)
        if (found === undefined) throw new Error(`勘定科目「${name}」がない`)
        return found
      }
      const cash = accountOf('現金')
      const supplies = accountOf('消耗品費')
      const entry = (account: typeof cash) => ({ accountId: account.id, accountName: account.name, subAccountId: null, subAccountName: null, amount: 500 })
      const at = '2027-05-01T10:00:00+09:00'
      const base = { id: VOUCHER_ID, date: '2027-05-01', closing: false, kind: options.kind ?? 'cashbook', origin: null, businessPercent: null, createdAt: at, updatedAt: at }
      const voucher: Voucher = options.isDraft
        ? {
            ...base,
            no: null,
            draft: true,
            enteredAt: null,
            lines: [{ debit: { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: null }, credit: { ...entry(cash), amount: null }, text: '架空の行' }],
          }
        : { ...base, no: 1, draft: false, enteredAt: at, lines: [{ debit: entry(supplies), credit: entry(cash), text: '架空の行' }] }
      const accounts = year.accounts.map((account) =>
        account.id === supplies.id && options.hasSubAccount
          ? { ...account, subAccounts: [{ id: 's_aaaaaaaaaaa1', name: '架空の補助', kana: 'KAKUU', visible: true, opening: 0 }] }
          : account,
      )
      return { ...year, lastVoucherNo: options.isDraft ? 0 : 1, accounts, vouchers: [voucher] }
    })
}

describe('事務手続の書類の打ちかけ', () => {
  it('離れている間に、直していた書類の保存が取り消されたら、打ちかけを使わず、前の書類を書き換えない', async () => {
    const first = { from: '2027-01-01', operator: '架空 一郎', deadline: '取引の翌月末まで', location: '架空の場所', other: '' }
    const { wrapper, store } = await openApp('事務手続の書類', (storage) => writeProcedures(storage, FOLDER, [first]))
    await startEditing(wrapper, NEXT)
    await fieldByLabel(wrapper, FROM_LABEL).setValue('2027-07-01')
    await click(clickableByName(wrapper.get('main'), '保存'))
    await startEditing(wrapper, FIX)
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 次郎')

    await goTo(wrapper, '出納帳')
    await press('z', { metaKey: true })
    await goTo(wrapper, '事務手続の書類')

    expect(store.office.value?.procedures).toEqual([first])
    expect(textOf(wrapper.get('main'))).not.toContain(compact('架空 次郎'))
    expect(clickableByName(wrapper.get('main'), FIX).exists()).toBe(true)
  })
})

describe('全角で打った開始残高', () => {
  it('勘定科目を足すと、開始残高の欄は空に戻る', async () => {
    const { wrapper, store } = await openApp('勘定科目・補助科目')
    await byLabel(wrapper, '新しい勘定科目の名前').setValue('架空の預金')
    await focusField(byLabel(wrapper, '新しい勘定科目の開始残高').element)
    await typeComposing('１２０００')
    await byLabel(wrapper, '新しい勘定科目の開始残高').trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(store.year.value?.accounts.find((account) => account.name === '架空の預金')?.opening).toBe(12000)
    expect(byLabel(wrapper, '新しい勘定科目の開始残高').element.value).toBe('')
  })

  it.each(['Tab', 'Enter'])('補助科目を %s で足すと、次に足す補助科目へ残らない', async (key) => {
    const { wrapper, store } = await openApp('勘定科目・補助科目')
    const row = wrapper.get('main').findAll('.r').find((item) => compact(item.element.children[2]?.textContent ?? '') === '普通預金')
    if (row === undefined) throw new Error('普通預金の行がない')
    row.element.children[1].dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()
    await byLabel(wrapper, '普通預金の新しい補助科目の名前').setValue('架空のA銀行')
    await focusField(byLabel(wrapper, '普通預金の新しい補助科目の開始残高').element)
    await typeComposing('１２０００')

    await press(key)
    await typeText('架空のB銀行')
    await press('Enter')

    const added = store.year.value?.accounts.find((account) => account.name === '普通預金')?.subAccounts.map((sub) => [sub.name, sub.opening])
    expect(added).toEqual([['架空のA銀行', 12000], ['架空のB銀行', 0]])
  })
})

describe('金額だけを入れた出納帳の行', () => {
  const UNREADABLE: [string, Partial<CashbookRowInput>][] = [
    ['読めない金額', { expenseInput: '1,00' }],
    ['収入と支出の両方', { incomeInput: '1000', expenseInput: '500' }],
  ]

  it.each(UNREADABLE)('%s でも、新しい行も既にある入力途中の行も残る', async (_, input) => {
    const { store } = await openApp('出納帳')
    if (store.year.value === null) throw new Error('帳簿がない')
    const tab = listCashbookTabs(store.year.value, [])[0]
    const isLeft = (id: string | undefined): boolean => store.year.value?.vouchers.some((voucher) => voucher.id === id) === true

    const added = store.saveCashbookRow({ voucherId: null, tab, input: { ...emptyCashbookRowInput(), ...input } })
    expect(isLeft(added?.id)).toBe(true)

    const draft = store.saveCashbookRow({ voucherId: null, tab, input: { ...emptyCashbookRowInput(), expenseInput: '100' } })
    store.saveCashbookRow({ voucherId: draft?.id ?? null, tab, input: { ...emptyCashbookRowInput(), ...input } })
    expect(isLeft(draft?.id)).toBe(true)
  })

  it('行を離れると、赤い行になって理由が出る', async () => {
    const { wrapper } = await openApp('出納帳')
    await focusNewRow(wrapper)
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await typeText('1,00')
    await leaveTable(wrapper)

    expect(tableRows(wrapper).some(isDraftRow)).toBe(true)
    expect(alertTexts(wrapper)).not.toEqual([])
  })

  it('残った赤い行は、前の日付を入れてもいちばん下に残り、押して離れただけでは消えない。そろうと日付の順の場所へ移る', async () => {
    const { wrapper, store } = await openApp('出納帳', withVoucher({ isDraft: false, hasSubAccount: false }))
    await focusNewRow(wrapper)
    await typeText('1/15')
    await focusField(fieldIn(newRow(wrapper), '支出'))
    await typeText('1,00')
    await leaveTable(wrapper)
    expect(isDraftRow(tableRows(wrapper).at(-1) as Element)).toBe(true)
    expect(wrapper.find('[aria-label="新しい行を入力"]').exists()).toBe(false)

    await clickRow(tableRows(wrapper).find(isDraftRow) as Element)
    await clickRow(rowContaining(wrapper, '架空の行'))

    expect(store.year.value?.vouchers).toHaveLength(2)
    expect(tableRows(wrapper).filter(isDraftRow)).toHaveLength(1)

    await clickRow(tableRows(wrapper).at(-1) as Element)
    const editing = document.activeElement?.closest('.book-row') as Element
    await focusField(fieldIn(editing, '相手科目'))
    await typeText('消耗')
    await press('Tab')
    await focusField(fieldIn(document.activeElement?.closest('.book-row') as Element, '支出'))
    await typeText('100')
    await leaveTable(wrapper)

    expect(tableRows(wrapper).filter(isDraftRow)).toEqual([])
    const texts = tableRows(wrapper).map((row) => compact(row.textContent ?? ''))
    expect(texts.findIndex((text) => text.includes('1/15'))).toBeLessThan(texts.findIndex((text) => text.includes('架空の行')))
    expect(wrapper.find('[aria-label="新しい行を入力"]').exists()).toBe(true)
  })
})

describe('いちばん下の行', () => {
  it('前に「補助科目なし」で確定した行は、変えていなければ、tab で新しい行へ進む', async () => {
    const { wrapper } = await openApp('出納帳', withVoucher({ isDraft: false, hasSubAccount: true }))
    await clickRow(rowContaining(wrapper, '架空の行'))
    await focusField(fieldIn(rowContaining(wrapper, '架空の行'), '支出'))

    await press('Tab')

    expect(activeFieldName()).toBe('日付')
    expect(newRow(wrapper).contains(document.activeElement)).toBe(true)
  })

  it('補助科目の欄に、選んでいない文字が残っていれば、↓ で新しい行へ進まず、文字も残る', async () => {
    const { wrapper } = await openApp('出納帳', withVoucher({ isDraft: false, hasSubAccount: true }))
    await clickRow(rowContaining(wrapper, '架空の行'))
    const field = fieldIn(rowContaining(wrapper, '架空の行'), '補助科目')
    await focusField(field)
    await typeText('ZZZ')

    await press('ArrowDown')

    expect(document.activeElement).toBe(field)
    expect(field.value).toBe('ZZZ')
  })

  it('書きかけにして新しい行を押すと、赤い行と理由だけが残り、新しい行は出ない', async () => {
    const { wrapper } = await openApp('出納帳', withVoucher({ isDraft: false, hasSubAccount: false }))
    await clickRow(rowContaining(wrapper, '架空の行'))
    await focusField(fieldIn(rowContaining(wrapper, '架空の行'), '支出'))
    await typeText('')

    await clickRow(newRow(wrapper))

    expect(isDraftRow(tableRows(wrapper).at(-1) as Element)).toBe(true)
    expect(alertTexts(wrapper).join()).toContain('金額を入れてください')
    expect(wrapper.find('main table input, main .book-row input').exists()).toBe(false)
  })

  it('「行を見る」で開いた赤い行は、打ちかけを取り消しても、赤いまま理由を出す', async () => {
    const { wrapper, session } = await openApp('勘定科目・補助科目', withVoucher({ isDraft: true, hasSubAccount: false }))
    session.showVoucher({ voucherId: VOUCHER_ID, kind: 'cashbook' })
    await flushPromises()
    const before = alertTexts(wrapper)
    expect(before).not.toEqual([])
    await focusField(fieldIn(rowContaining(wrapper, '架空の行'), '摘要'))
    await typeText('架空の変更')

    await press('z', { metaKey: true })

    expect(alertTexts(wrapper)).toEqual(before)
  })
})

describe('振替伝票', () => {
  it('「行を見る」で開いた赤い伝票は、打ちかけを取り消しても、赤いまま理由を出す', async () => {
    const { wrapper, session } = await openApp('勘定科目・補助科目', withVoucher({ isDraft: true, hasSubAccount: false, kind: 'transfer' }))
    session.showVoucher({ voucherId: VOUCHER_ID, kind: 'transfer' })
    await flushPromises()
    const before = alertTexts(wrapper)
    expect(before).not.toEqual([])
    await enterLine(wrapper, 0, '摘要')
    await typeText('架空の変更')

    await press('z', { metaKey: true })

    expect(alertTexts(wrapper)).toEqual(before)
  })

  it('日付の欄の打ちかけを取り消しても、日付の理由が残り、tab で次の欄へ移れる', async () => {
    const { wrapper, session, store } = await openApp('勘定科目・補助科目', async (storage) => {
      await withVoucher({ isDraft: true, hasSubAccount: false, kind: 'transfer' })(storage)
      await editYearFile(storage, FOLDER, YEAR, (year): YearFile => ({ ...year, vouchers: year.vouchers.map((voucher) => ({ ...voucher, date: null }) as Voucher) }))
    })
    session.showVoucher({ voucherId: VOUCHER_ID, kind: 'transfer' })
    await flushPromises()
    const before = alertTexts(wrapper)
    expect(before.join()).toContain('日付を入れてください')
    expect(activeFieldName()).toBe('日付')
    await typeText('5/')

    await press('z', { metaKey: true })
    expect(alertTexts(wrapper)).toEqual(before)

    await press('Tab')
    expect(activeFieldName()).toBe('借方科目')
    expect(store.year.value?.vouchers).toHaveLength(1)
  })

  it('「行を見る」で開いた赤い伝票の日付を、打ってから空に戻しても、欄を離れるまで理由を出さず、離れるとまた出す', async () => {
    const { wrapper, session } = await openApp('勘定科目・補助科目', async (storage) => {
      await withVoucher({ isDraft: true, hasSubAccount: false, kind: 'transfer' })(storage)
      await editYearFile(storage, FOLDER, YEAR, (year): YearFile => ({ ...year, vouchers: year.vouchers.map((voucher) => ({ ...voucher, date: null }) as Voucher) }))
    })
    session.showVoucher({ voucherId: VOUCHER_ID, kind: 'transfer' })
    await flushPromises()
    const before = alertTexts(wrapper)
    await typeText('5/')
    expect(alertTexts(wrapper).join()).not.toContain('日付')

    await typeText('')

    expect(activeFieldName()).toBe('日付')
    expect(alertTexts(wrapper).join()).not.toContain('日付')

    await press('Tab')
    expect(alertTexts(wrapper)).toEqual(before)
  })

  it('補助科目の欄に、選んでいない文字が残っていれば、摘要の tab で新しい伝票へ移らない', async () => {
    const { wrapper } = await openApp('振替伝票', withVoucher({ isDraft: false, hasSubAccount: true, kind: 'transfer' }))
    await click(clickableByName(wrapper.get('main'), '前の伝票'))
    await enterLine(wrapper, 0, '借方の補助科目')
    await typeText('ZZZ')
    await focusField(byLabel(wrapper, '摘要').element)

    await press('Tab')

    expect(slipCount(wrapper)).not.toContain('新規')
  })

  it('前に「補助科目なし」で確定した伝票は、変えていなければ、摘要の tab で新しい伝票へ移る', async () => {
    const { wrapper } = await openApp('振替伝票', withVoucher({ isDraft: false, hasSubAccount: true, kind: 'transfer' }))
    await click(clickableByName(wrapper.get('main'), '前の伝票'))
    expect(slipCount(wrapper)).not.toContain('新規')
    await enterLine(wrapper, 0, '摘要')

    await press('Tab')

    expect(slipCount(wrapper)).toContain('新規')
  })
})

describe('残した絞り込み', () => {
  it.each([
    ['5', ''],
    ['7', '7'],
  ])('「訂正済」（5番）で開いた履歴の番号が %s のとき、メニューから開き直すと「%s」になる', async (noText, expected) => {
    const { wrapper, session } = await openApp('出納帳')
    session.showVoucherHistory(5)
    await flushPromises()
    session.pageState.history.noText.value = noText

    await goTo(wrapper, '出納帳')
    await goTo(wrapper, '訂正・削除の履歴')

    expect(session.pageState.history.noText.value).toBe(expected)
  })

  it('仕訳日記帳で選んだ勘定科目の名前を変えると、戻ったときに新しい名前で出る', async () => {
    const { wrapper, store, session } = await openApp('勘定科目・補助科目')
    store.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の積立', kana: '', opening: 0, formLine: null })
    const id = store.year.value?.accounts.find((account) => account.name === '架空の積立')?.id
    if (id === undefined) throw new Error('足した勘定科目がない')
    session.pageState.journal.accountId.value = id
    store.changeAccounts({ type: 'rename', id, name: '架空の新しい積立' })

    await goTo(wrapper, '仕訳日記帳')

    expect(textOf(wrapper.get('main [aria-label="勘定科目"]'))).toContain('架空の新しい積立')
  })
})

it('行を入力している間に開いた「表示の大きさ」は、esc で閉じ、カーソルは入力の欄に残る', async () => {
  const { wrapper } = await openApp('出納帳')
  await focusNewRow(wrapper)
  await click(clickableByName(wrapper.get('header'), '表示の大きさ'))
  expect(wrapper.find('.panel').exists()).toBe(true)

  await press('Escape')

  expect(wrapper.find('.panel').exists()).toBe(false)
  expect(activeFieldName()).toBe('日付')
})
