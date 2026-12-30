// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { activeFieldName, alertTexts, fieldIn, focusField, focusNewRow, isDraftRow, newRow, press, tableRows, typeAndTab, typeText } from './cashbookInput'
import { cancelDelete, confirmDelete } from './deleteConfirm'
import { mountApp, selectedTabName, storageWithLedgers, tabs, textOf } from './mountApp'
import { ACCOUNT, TEST_YEAR, yearFolderOf } from './support'
import { enterDate, enterLine, filledLines, mountTransferPage, openPage, pageButton, slipCount } from './transferPage'
import { cardFieldIn, editingCardRow, focusNewCardRow, mountCardPage } from './cardPage'

enableAutoUnmount(afterEach)

// Issue 旧#63。表示中の補助科目が無い勘定科目で、補助科目の欄に打った文字が、知らせなしに消えないこと（要件定義.md 4章）。
const FOLDER = yearFolderOf('架空の事業所', TEST_YEAR)
const FORM_NAME = '[aria-label="追加する補助科目の名前"]'
const NOT_ALLOWED = 'この勘定科目には補助科目を付けられません'

const isFormShown = (wrapper: VueWrapper): boolean => wrapper.find(FORM_NAME).exists()
const editing = (wrapper: VueWrapper): Element => {
  const row = tableRows(wrapper).find((item) => item.classList.contains('editing'))
  if (row === undefined) throw new Error('入力している行が無い')
  return row
}

// 本物のクリックと同じ順に送る。止められなければ、押せる要素へフォーカスが移る
async function pressMouse(target: { element: Element } | Element): Promise<void> {
  const element = target instanceof Element ? target : target.element
  const send = (type: string): boolean => element.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
  send('pointerdown')
  if (send('mousedown')) {
    const focusable = element.closest<HTMLElement>('button, input')
    if (focusable !== null) focusable.focus()
    else (document.activeElement as HTMLElement).blur()
  }
  send('click')
  await flushPromises()
}

async function mountRow(account: string, text: string, amountField: '収入' | '支出' = '支出') {
  const storage = await storageWithLedgers([{ name: '架空の事業所', filing: 'blue', year: TEST_YEAR }])
  const mounted = await mountApp(storage, () => new Date('2026-05-20T09:30:00+09:00'))
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  const { wrapper } = mounted
  await focusNewRow(wrapper)
  await typeAndTab('5/3')
  await typeAndTab(account)
  await focusField(fieldIn(newRow(wrapper), amountField))
  await typeText('500')
  await focusField(fieldIn(newRow(wrapper), '補助科目'))
  await typeText(text)
  return mounted
}

describe('出納帳: 補助科目の無い勘定科目の、補助科目の欄に残った文字', () => {
  it.each<[string, () => Promise<unknown>]>([
    ['tab', () => press('Tab')],
    ['shift + tab', () => press('Tab', { shiftKey: true })],
    ['一覧を閉じたあとの ↓', async () => (await press('Escape'), press('ArrowDown'))],
    ['一覧を閉じたあとの ↑', async () => (await press('Escape'), press('ArrowUp'))],
    ['一覧を閉じたあとの →', async () => (await press('Escape'), press('ArrowRight'))],
    ['一覧を閉じたあとの return', async () => (await press('Escape'), press('Enter'))],
    ['command + 2', () => press('2', { metaKey: true })],
    ['command + F', () => press('f', { metaKey: true })],
  ])('%s で離れようとすると、足す窓を出す。行は入力したままで、赤くならない', async (_, leave) => {
    const { wrapper, store } = await mountRow('消耗', 'テスト')
    const tab = selectedTabName(wrapper)
    await leave()
    expect(isFormShown(wrapper)).toBe(true)
    expect(wrapper.get<HTMLInputElement>(FORM_NAME).element.value).toBe('テスト')
    expect(selectedTabName(wrapper)).toBe(tab)
    expect(isDraftRow(editing(wrapper))).toBe(false)
    expect(store.year.value?.vouchers).toEqual([])
  })

  it.each<[string, (wrapper: VueWrapper) => { element: Element } | Element]>([
    ['ほかの欄', (wrapper) => fieldIn(editing(wrapper), '支出')],
    ['ほかのタブ', (wrapper) => tabs(wrapper)[1]],
    ['ヘッダーのボタン', (wrapper) => wrapper.get('header .search')],
    ['メニュー', (wrapper) => wrapper.findAll('nav a, nav button').find((item) => textOf(item) === '振替伝票') as { element: Element }],
    ['何も無い所', (wrapper) => wrapper.get('main')],
  ])('%s を押しても、押した先へは移らず、足す窓を出す。窓を出している間に押しても同じ', async (_, targetOf) => {
    const { wrapper, store } = await mountRow('消耗', 'テスト')
    const tab = selectedTabName(wrapper)
    for (let time = 0; time < 2; time += 1) {
      await pressMouse(targetOf(wrapper))
      expect(isFormShown(wrapper)).toBe(true)
      expect(wrapper.element.contains(document.activeElement)).toBe(true)
      expect(document.activeElement?.closest('.popup')).not.toBeNull()
      expect(selectedTabName(wrapper)).toBe(tab)
    }
    expect(store.year.value?.vouchers).toEqual([])
  })

  it('return で足して選ぶ。そのあとは離れられる', async () => {
    const { wrapper, store } = await mountRow('消耗', 'テスト')
    await press('Tab')
    await press('Enter')
    expect(isFormShown(wrapper)).toBe(false)
    expect(fieldIn(editing(wrapper), '補助科目').value).toBe('テスト')
    await pressMouse(wrapper.get('main'))
    const sub = store.year.value?.accounts.find((account) => account.id === ACCOUNT.supplies)?.subAccounts[0]
    expect(sub).toMatchObject({ name: 'テスト' })
    expect(store.year.value?.vouchers).toMatchObject([{ draft: false, lines: [{ debit: { subAccountId: sub?.id } }] }])
  })

  it('esc で欄に戻り、文字は残る。文字を消せば、窓を出さずに、補助科目なしで入る', async () => {
    const { wrapper, store } = await mountRow('消耗', 'テスト')
    await press('Tab')
    await press('Escape')
    expect(isFormShown(wrapper)).toBe(false)
    expect(activeFieldName()).toBe('補助科目')
    expect(fieldIn(editing(wrapper), '補助科目').value).toBe('テスト')
    await typeText('')
    await press('Tab')
    expect(isFormShown(wrapper)).toBe(false)
    expect(activeFieldName()).toBe('摘要')
    await pressMouse(wrapper.get('main'))
    expect(store.year.value?.vouchers).toMatchObject([{ draft: false, lines: [{ debit: { subAccountId: null } }] }])
  })

  it('足す窓を出したまま補助科目の欄を押すと、窓を閉じて欄に戻る。打ち直して離れると、打ち直した文字で窓を出す', async () => {
    const { wrapper } = await mountRow('消耗', 'テスト')
    await press('Tab')
    await pressMouse(fieldIn(editing(wrapper), '補助科目'))
    expect(isFormShown(wrapper)).toBe(false)
    expect(activeFieldName()).toBe('補助科目')
    await typeText('テスト2')
    await press('Tab')
    expect(wrapper.get<HTMLInputElement>(FORM_NAME).element.value).toBe('テスト2')
    await pressMouse(fieldIn(editing(wrapper), '補助科目'))
    await typeText('')
    await press('Tab')
    expect(isFormShown(wrapper)).toBe(false)
    expect(activeFieldName()).toBe('摘要')
  })

  it('「表示の大きさ」は、足す窓を出さずに使える。文字も欄も残る', async () => {
    const { wrapper } = await mountRow('消耗', 'テスト')
    await pressMouse(wrapper.get('button[aria-label="表示の大きさ"]'))
    expect(wrapper.find('[role="group"][aria-label="表示の大きさ"]').exists()).toBe(true)
    expect(isFormShown(wrapper)).toBe(false)
    expect(activeFieldName()).toBe('補助科目')
    expect(fieldIn(editing(wrapper), '補助科目').value).toBe('テスト')
  })

  it('欄の文字をなぞって選び、欄の外で離しても、足す窓を出さない', async () => {
    const { wrapper } = await mountRow('消耗', 'テスト')
    const send = (target: Element, type: string) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }))
    const input = fieldIn(editing(wrapper), '補助科目')
    send(input, 'pointerdown')
    send(input, 'mousedown')
    send(editing(wrapper), 'click')
    await flushPromises()
    expect(isFormShown(wrapper)).toBe(false)
    expect(activeFieldName()).toBe('補助科目')
    // 次に欄の外を押したときは、窓を出す
    await pressMouse(wrapper.get('main'))
    expect(isFormShown(wrapper)).toBe(true)
  })

  it('押す操作とキーのほかでフォーカスが移っても、足す窓を出す。別のアプリへ移っただけなら出さない', async () => {
    const { wrapper } = await mountRow('消耗', 'テスト')
    document.activeElement?.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
    await flushPromises()
    expect(isFormShown(wrapper)).toBe(false)
    wrapper.get<HTMLButtonElement>('header .search').element.focus()
    await flushPromises()
    expect(isFormShown(wrapper)).toBe(true)
    expect(document.activeElement?.closest('.popup')).not.toBeNull()
  })

  it('command + Z では、足す窓を出さずに、打ちかけの行を捨てる', async () => {
    const { wrapper, store } = await mountRow('消耗', 'テスト')
    await press('z', { metaKey: true })
    expect(isFormShown(wrapper)).toBe(false)
    expect(store.year.value?.vouchers).toEqual([])
    expect(fieldIn(newRow(wrapper), '補助科目').value).toBe('')
  })

  it('元入金では、窓を出さずに欄に留まり、行を赤くして理由を出す。文字を消すと進める', async () => {
    const { wrapper, store } = await mountRow('元入金', 'テスト', '収入')
    for (const leave of [() => press('Tab'), () => pressMouse(wrapper.get('main')), () => pressMouse(tabs(wrapper)[1])]) {
      await leave()
      expect(isFormShown(wrapper)).toBe(false)
      expect(activeFieldName()).toBe('補助科目')
      expect(alertTexts(wrapper)).toEqual([NOT_ALLOWED])
      expect(isDraftRow(editing(wrapper))).toBe(true)
    }
    // 打ち直している間は出さず、また離れようとすると出す
    await typeText('テスト2')
    expect(alertTexts(wrapper)).toEqual([])
    expect(isDraftRow(editing(wrapper))).toBe(false)
    await press('Tab')
    expect(alertTexts(wrapper)).toEqual([NOT_ALLOWED])
    await typeText('')
    expect(alertTexts(wrapper)).toEqual([])
    await pressMouse(wrapper.get('main'))
    expect(store.year.value?.vouchers).toMatchObject([{ draft: false }])
  })
})

describe('振替伝票: 補助科目の無い勘定科目の、補助科目の欄に残った文字', () => {
  async function mountLine(account: string) {
    const mounted = await mountTransferPage()
    const { wrapper } = mounted
    await enterDate(wrapper)
    await typeText('5/3')
    await enterLine(wrapper, 0, '借方科目')
    await typeAndTab(account)
    await enterLine(wrapper, 0, '借方金額')
    await typeText('500')
    await enterLine(wrapper, 0, '貸方科目')
    await typeAndTab('現金')
    await enterLine(wrapper, 0, '貸方金額')
    await typeText('500')
    await enterLine(wrapper, 0, '借方の補助科目')
    await typeText('テスト')
    return mounted
  }

  it('tab・新規伝票・command + N で離れようとすると、足す窓を出す。return で足す', async () => {
    const { wrapper } = await mountLine('消耗')
    const count = slipCount(wrapper)
    for (const leave of [() => press('Tab'), () => pressMouse(pageButton(wrapper, '新規伝票')), () => press('n', { metaKey: true })]) {
      await leave()
      expect(isFormShown(wrapper)).toBe(true)
      expect(slipCount(wrapper)).toBe(count)
      await press('n', { metaKey: true })
      expect(isFormShown(wrapper)).toBe(true)
      await press('Escape')
      expect(isFormShown(wrapper)).toBe(false)
    }
    await press('Tab')
    await press('Enter')
    expect(filledLines(wrapper)[0].slice(0, 2)).toEqual(['消耗品費', 'テスト'])
  })

  it('「削除」は、足す窓を出さずに、消す前の確認を出す。「やめる」なら打った文字が残り、「削除」なら伝票を消す', async () => {
    const { wrapper } = await mountLine('消耗')
    await pressMouse(pageButton(wrapper, '削除'))
    expect(isFormShown(wrapper)).toBe(false)
    await cancelDelete()
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    expect(filledLines(wrapper)[0].slice(0, 2)).toEqual(['消耗品費', 'テスト'])
    await pressMouse(pageButton(wrapper, '削除'))
    await confirmDelete()
    expect(isFormShown(wrapper)).toBe(false)
    expect(filledLines(wrapper)).toEqual([])
  })

  it('元入金では、窓を出さずに欄に留まり、理由を出す', async () => {
    const { wrapper } = await mountLine('元入金')
    await pressMouse(pageButton(wrapper, '新規伝票'))
    expect(isFormShown(wrapper)).toBe(false)
    expect(activeFieldName()).toBe('借方の補助科目')
    expect(alertTexts(wrapper)).toEqual([NOT_ALLOWED])
    // 打ち直している間は出さず、また離れようとすると出す
    await typeText('テスト2')
    expect(alertTexts(wrapper)).toEqual([])
    await pressMouse(pageButton(wrapper, '新規伝票'))
    expect(alertTexts(wrapper)).toEqual([NOT_ALLOWED])
  })

  it('ブックマークの中身では、今までどおり離れられる', async () => {
    const { wrapper } = await mountTransferPage()
    await openPage(wrapper, '振替伝票')
    await pressMouse(pageButton(wrapper, 'ブックマークを追加'))
    await enterLine(wrapper, 0, '借方科目')
    await typeAndTab('消耗')
    await enterLine(wrapper, 0, '借方の補助科目')
    await typeText('テスト')
    await press('Tab')
    expect(isFormShown(wrapper)).toBe(false)
    expect(activeFieldName()).toBe('借方金額')
  })
})

describe('カード: 補助科目の無い勘定科目の、補助科目の欄に残った文字', () => {
  async function mountCardRow(account: string) {
    const mounted = await mountCardPage()
    await focusNewCardRow(mounted.wrapper)
    await typeAndTab('5/3')
    await typeAndTab(account)
    await focusField(cardFieldIn(editingCardRow(mounted.wrapper), '補助科目'))
    await typeText('テスト')
    return mounted
  }

  it('離れようとすると、足す窓を出す', async () => {
    const { wrapper } = await mountCardRow('消耗')
    await pressMouse(wrapper.get('main'))
    expect(isFormShown(wrapper)).toBe(true)
    await press('Enter')
    expect(cardFieldIn(editingCardRow(wrapper), '補助科目').value).toBe('テスト')
  })

  it('元入金では、欄に留まり、理由を出す', async () => {
    const { wrapper } = await mountCardRow('元入金')
    await press('Tab')
    expect(activeFieldName()).toBe('補助科目')
    expect(alertTexts(wrapper)).toEqual([NOT_ALLOWED])
    // 打ち直している間は出さず、また離れようとすると出す
    await typeText('テスト2')
    expect(alertTexts(wrapper)).toEqual([])
    await press('Tab')
    expect(alertTexts(wrapper)).toEqual([NOT_ALLOWED])
  })
})
