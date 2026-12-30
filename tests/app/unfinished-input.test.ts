// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { OfficeFile } from '@core/model'
import {
  activeFieldName,
  alertTexts,
  clickRow,
  fieldIn,
  focusField,
  focusNewRow,
  isDraftRow,
  leaveTable,
  newRow,
  press,
  rowContaining,
  tableRows,
  typeAndTab,
  typeText,
} from './cashbookInput'
import { click, clickableByName, editYearFile, mountApp, selectedTabName, storageWithLedgers, tabs, textOf } from './mountApp'
import { TEST_YEAR, yearFolderOf } from './support'
import { enterLine, filledLines, isDisabled, isSlipRed, mountTransferPage, openPage, pageButton } from './transferPage'

enableAutoUnmount(afterEach)

// 選びかけの文字・補助科目を足す窓・手を入れていない複製を、消したり二重に登録したりしないこと（要件定義.md 4章・5.4）。
const FOLDER = yearFolderOf('架空の事業所', TEST_YEAR)
const DEPOSIT_ID = 'k_004' // 普通預金

// 普通預金に A銀行・B銀行がある帳簿の、現金の出納帳
async function mountCashbook() {
  const storage = await storageWithLedgers([{ name: '架空の事業所', filing: 'blue', year: TEST_YEAR }])
  await editYearFile(storage, FOLDER, TEST_YEAR, (year) => ({
    ...year,
    accounts: year.accounts.map((account) =>
      account.id !== DEPOSIT_ID
        ? account
        : {
            ...account,
            subAccounts: [
              { id: 's_aaaaaaaaaaa1', name: 'A銀行', kana: 'AGINKOU', visible: true, opening: 0 },
              { id: 's_aaaaaaaaaaa2', name: 'B銀行', kana: 'BGINKOU', visible: true, opening: 0 },
            ],
          },
    ),
  }))
  const mounted = await mountApp(storage, () => new Date('2026-05-20T09:30:00+09:00'))
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  await openTab(mounted.wrapper, '現金')
  return mounted
}

async function openTab(wrapper: VueWrapper, name: string): Promise<void> {
  const tab = tabs(wrapper).find((item) => textOf(item).endsWith(name))
  if (tab === undefined) throw new Error(`「${name}」のタブが無い`)
  await click(tab)
}

// 新しい行の補助科目の欄に、候補に無い名前を打って、足す窓を出す
async function openAddForm(wrapper: VueWrapper, name: string): Promise<void> {
  await focusNewRow(wrapper)
  await typeAndTab('5/3')
  await typeAndTab('普通')
  await typeText(name)
  await press('Enter')
}

const isAddFormShown = (wrapper: VueWrapper): boolean => wrapper.find('[aria-label="追加する補助科目の名前"]').exists()

// 別のウインドウやアプリへ移ったとき。欄が activeElement のまま、移り先の無い focusout が届く
async function switchWindow(): Promise<void> {
  document.activeElement?.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
  await flushPromises()
}

describe('補助科目を足す窓', () => {
  it('窓を出した return の押し続けでは足さない。押し直すと足す', async () => {
    const { wrapper, store } = await mountCashbook()
    const names = () => store.year.value?.accounts.find((account) => account.id === DEPOSIT_ID)?.subAccounts.map((sub) => sub.name)
    await openAddForm(wrapper, 'C銀行')
    document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, repeat: true }))
    await flushPromises()
    expect(names()).toEqual(['A銀行', 'B銀行'])
    expect(isAddFormShown(wrapper)).toBe(true)
    await press('Enter')
    expect(names()).toEqual(['A銀行', 'B銀行', 'C銀行'])
  })

  it('見出しを押しても、欄からフォーカスを外さない。欄を押すのは止めない', async () => {
    const { wrapper } = await mountCashbook()
    await openAddForm(wrapper, 'C銀行')
    const press = (selector: string): boolean => {
      const event = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      wrapper.get(`.popup ${selector}`).element.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(press('.title')).toBe(true)
    expect(press('[aria-label="追加する補助科目の名前"]')).toBe(false)
  })

  it('フォーカスがどこにも無くなったら閉じる。別のアプリへ移っただけなら開いたまま', async () => {
    const { wrapper } = await mountCashbook()
    await openAddForm(wrapper, 'C銀行')
    await switchWindow()
    expect(isAddFormShown(wrapper)).toBe(true)
    ;(document.activeElement as HTMLElement).blur()
    await flushPromises()
    expect(isAddFormShown(wrapper)).toBe(false)
  })

  it('開いているタブの勘定科目に1つ目の補助科目を足しても、別の勘定科目のタブへ移らず、開いた伝票が残る', async () => {
    const { wrapper } = await mountCashbook()
    await openPage(wrapper, '振替伝票')
    await enterLine(wrapper, 0, '借方科目')
    await typeAndTab('小口')
    await enterLine(wrapper, 0, '借方金額')
    await typeText('100')
    await enterLine(wrapper, 0, '貸方科目')
    await typeAndTab('普通')
    await enterLine(wrapper, 0, '摘要')
    await typeText('補充')
    await openPage(wrapper, '出納帳')
    await openTab(wrapper, '小口現金')
    await clickRow(rowContaining(wrapper, '補充'))
    await enterLine(wrapper, 0, '借方の補助科目')
    await typeText('店')
    await press('Enter')
    await press('Enter')
    expect(selectedTabName(wrapper)).toContain('小口現金')
    expect(filledLines(wrapper)[0].slice(0, 2)).toEqual(['小口現金', '店'])
  })
})

describe('出納帳の途中の行', () => {
  it('補助科目の欄にいるまま別のアプリへ移っても、赤くしない', async () => {
    const { wrapper } = await mountCashbook()
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await typeAndTab('普通')
    await switchWindow()
    expect(activeFieldName()).toBe('補助科目')
    expect(isDraftRow(newRow(wrapper))).toBe(false)
    expect(alertTexts(wrapper)).toEqual([])
  })

  it('打ちかけの文字だけの行に戻って、文字を消して離れたら、行を残さない', async () => {
    const { wrapper, store } = await mountCashbook()
    const count = tableRows(wrapper).length
    await focusNewRow(wrapper)
    await focusField(fieldIn(newRow(wrapper), '相手科目'))
    await typeText('ほげほげ')
    await click(clickableByName(wrapper.get('nav'), '振替伝票'))
    await click(clickableByName(wrapper.get('nav'), '出納帳'))
    expect(activeFieldName()).toBe('相手科目')
    await typeText('')
    await leaveTable(wrapper)
    expect(store.year.value?.vouchers).toEqual([])
    expect(tableRows(wrapper)).toHaveLength(count)
  })
})

describe('振替伝票から新しい伝票へ進む', () => {
  // 補助科目の空いたブックマーク
  const withoutSubAccounts = (office: OfficeFile): OfficeFile => ({
    ...office,
    bookmarks: office.bookmarks.map((bookmark) => ({
      ...bookmark,
      lines: bookmark.lines.map((line) => ({
        ...line,
        debit: line.debit && { ...line.debit, subAccountId: null, subAccountName: null },
        credit: line.credit && { ...line.credit, subAccountId: null, subAccountName: null },
      })),
    })),
  })

  it('空の伝票に、候補から選んでいない文字があれば進まない。「削除」で消すと進める', async () => {
    const { wrapper } = await mountTransferPage()
    await enterLine(wrapper, 0, '借方科目')
    await typeText('ほげほげ')
    await press('n', { metaKey: true })
    expect(isSlipRed(wrapper)).toBe(true)
    expect(alertTexts(wrapper)).toContain('日付を入れてください')
    expect(wrapper.get<HTMLInputElement>('[aria-label="借方科目"]').element.value).toBe('ほげほげ')
    expect(isDisabled(pageButton(wrapper, '削除'))).toBe(false)
    await click(pageButton(wrapper, '削除'))
    expect(isSlipRed(wrapper)).toBe(false)
    expect(filledLines(wrapper)).toEqual([])
  })

  it('ブックマークの伝票の補助科目に、候補から選んでいない文字があれば進まない', async () => {
    const { wrapper } = await mountTransferPage({ editOffice: withoutSubAccounts })
    await press('1', { ctrlKey: true })
    await enterLine(wrapper, 0, '貸方の補助科目')
    await typeText('未登録銀行')
    await press('n', { metaKey: true })
    expect(isSlipRed(wrapper)).toBe(true)
    expect(wrapper.get<HTMLInputElement>('[aria-label="貸方の補助科目"]').element.value).toBe('未登録銀行')
  })

  // 欄のそろった伝票の複製を出す
  async function mountWithCopy() {
    const mounted = await mountTransferPage()
    for (let i = 0; i < 5; i++) await click(pageButton(mounted.wrapper, '前の伝票'))
    await click(pageButton(mounted.wrapper, '複製'))
    return { ...mounted, count: () => mounted.store.year.value?.vouchers.length }
  }

  it('手を入れていない複製は、欄がそろっていても、新規伝票で保存せずに入れ替える', async () => {
    const { wrapper, count } = await mountWithCopy()
    const before = count()
    await press('n', { metaKey: true })
    expect(count()).toBe(before)
    expect(filledLines(wrapper)).toEqual([])
  })

  it('手を入れていない複製でも、最後の摘要で tab を押すと登録する', async () => {
    const { wrapper, count } = await mountWithCopy()
    const before = count() ?? 0
    await enterLine(wrapper, filledLines(wrapper).length - 1, '摘要')
    await press('Tab')
    expect(count()).toBe(before + 1)
    expect(filledLines(wrapper)).toEqual([])
  })
})
