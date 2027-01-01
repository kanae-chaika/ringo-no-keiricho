// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { isBookCard } from '@core/ledger'
import type { Account } from '@core/model'
import { ACCOUNT, SUB_ACCOUNT } from '../fixtures/sampleBook'
import { alertTexts, press, settle } from './cashbookInput'
import { mountCardPage, mountCardSettingPage, payFromRadio, settingCardList, settingField, settingForm } from './cardPage'
import { click, clickableByName, compact, hasClickable, textOf } from './mountApp'
import { openNoticeDialog } from './procedures'
import { closeSampleYear } from './transferLedger'

enableAutoUnmount(afterEach)

// カードの設定の画面（要件定義.md 5.3、docs/design/CardSetting.dc.html）。
// 見本の帳簿（2024年度、今日は 2024-12-12）の Aカード（普通預金 / A銀行。月末締め・翌月27日払い・次の平日）と
// Bカード（帳簿にない口座）は、どちらも利用が入っている。

const name = (wrapper: VueWrapper) => settingField<HTMLInputElement>(wrapper, 'カードの名前')
const closing = (wrapper: VueWrapper) => settingField<HTMLSelectElement>(wrapper, '締め日')
const payMonth = (wrapper: VueWrapper) => settingField<HTMLSelectElement>(wrapper, '支払いの月')
const payDay = (wrapper: VueWrapper) => settingField<HTMLInputElement>(wrapper, '支払いの日')
const holiday = (wrapper: VueWrapper) => settingField<HTMLSelectElement>(wrapper, '土日祝のとき')
const account = (wrapper: VueWrapper) => settingField<HTMLSelectElement>(wrapper, '引き落とし口座の勘定科目')
const subAccount = (wrapper: VueWrapper) => settingField<HTMLSelectElement>(wrapper, '引き落とし口座の補助科目')
const button = (wrapper: VueWrapper, label: string) => clickableByName(settingForm(wrapper), label)
const isDisabled = (wrapper: VueWrapper, label: string): boolean => button(wrapper, label).attributes('disabled') !== undefined
const exampleText = (wrapper: VueWrapper): string => textOf(settingForm(wrapper).get('.example-body'))
// 選んでいる選択肢の文字（happy-dom は、:value で選んだ選択肢を option:checked で探せない）
const selectedText = (select: ReturnType<typeof closing>): string => {
  const option = select.findAll('option').find((item) => item.element.value === select.element.value)
  if (option === undefined) throw new Error(`選んでいる値（${select.element.value}）の選択肢がない`)
  return option.text()
}
const optionTexts = (select: ReturnType<typeof closing>): string[] => select.findAll('option').map((option) => option.text())

async function save(wrapper: VueWrapper): Promise<void> {
  await settingForm(wrapper).trigger('submit')
}

async function startAdding(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(wrapper.get('nav[aria-label="カードの一覧"]'), '＋ カードを追加'))
}

// 出納帳のタブへ移ってから、「カード」のタブに戻る
async function leaveAndReturn(wrapper: VueWrapper): Promise<void> {
  const screenTabs = wrapper.get('.screen-tabs')
  await click(clickableByName(screenTabs, '出納帳'))
  expect(wrapper.get('main h1').text()).toBe('出納帳')
  await click(clickableByName(screenTabs, 'カード'))
  expect(wrapper.get('main h1').text()).toBe('カードの設定')
}

// 利用の無いカード（Cカード）を足して、その設定を出したところ
async function addUnusedCard(wrapper: VueWrapper): Promise<void> {
  await startAdding(wrapper)
  await name(wrapper).setValue('Cカード')
  await save(wrapper)
}

describe('カードの設定の表示', () => {
  it('カードの一覧と、選んでいるカードの設定、その設定での例を出す', async () => {
    const { wrapper } = await mountCardSettingPage()

    expect(wrapper.get('main h1').text()).toBe('カードの設定')
    expect(settingCardList(wrapper)).toEqual(['Aカード普通預金/A銀行', 'Bカード個人の口座'])
    // ショートカットの札は、一覧の並び順で決まる（docs/design/CardSetting.dc.html の設計メモ）
    expect(wrapper.get('nav[aria-label="カードの一覧"]').findAll('button.item .k').map((key) => key.text())).toEqual(['⌘1', '⌘2'])
    expect(settingForm(wrapper).attributes('aria-label')).toBe('Aカードの設定')
    expect(name(wrapper).element.value).toBe('Aカード')
    expect(payFromRadio(wrapper, '帳簿にある口座（事業用）').element.checked).toBe(true)
    expect(selectedText(account(wrapper))).toBe('普通預金')
    expect(selectedText(subAccount(wrapper))).toBe('A銀行')
    expect(selectedText(closing(wrapper))).toBe('月末')
    expect(selectedText(payMonth(wrapper))).toBe('翌月')
    expect(payDay(wrapper).element.value).toBe('27')
    expect(selectedText(holiday(wrapper))).toBe('次の平日')
    // 今日（12/12）の利用は、翌年の 1/27（月）に引き落とし
    expect(exampleText(wrapper)).toBe(
      '12/12に利用→1/27（月）に引き落とし仕訳は、利用した日に「経費／未払金/Aカード」、引き落としの日に「未払金/Aカード／普通預金/A銀行」です。',
    )
  })

  it('ほかのタブへ移って「カード」のタブに戻ると、カードの設定のまま、選んだカードを出す', async () => {
    const { wrapper } = await mountCardSettingPage()
    await press('2', { metaKey: true })
    await leaveAndReturn(wrapper)

    expect(name(wrapper).element.value).toBe('Bカード')
  })

  // Issue 旧#160
  it('カードを足している途中でほかのタブへ移って戻ると、新しいカードを足す欄を、打ちかけの値を残さず初めの値で出す', async () => {
    const { wrapper } = await mountCardSettingPage()
    await startAdding(wrapper)
    await name(wrapper).setValue('Cカード')
    await payDay(wrapper).setValue('10')

    await leaveAndReturn(wrapper)

    expect(settingForm(wrapper).attributes('aria-label')).toBe('新しいカードの設定')
    expect(wrapper.get('nav[aria-label="カードの一覧"]').findAll('[aria-current="true"]')).toHaveLength(0)
    expect([name(wrapper).element.value, payDay(wrapper).element.value]).toEqual(['', '27'])
  })

  it('カードを足している途中でカードの画面へ戻り、「カードの設定」を押すと、足す欄ではなく、見ているカードの設定を出す', async () => {
    const { wrapper } = await mountCardSettingPage()
    await startAdding(wrapper)

    await click(clickableByName(wrapper.get('main'), 'カードの画面へ戻る'))
    await click(clickableByName(wrapper.get('main'), 'カードの設定'))

    expect(settingForm(wrapper).attributes('aria-label')).toBe('Aカードの設定')
  })

  it('引き落とし口座は、補助科目のある勘定科目のときだけ補助科目のプルダウンを出し、勘定科目を変えるといちばん上の補助科目にする', async () => {
    const { wrapper } = await mountCardSettingPage()
    const subNames = () => settingForm(wrapper).findAll('[aria-label="引き落とし口座の補助科目"]')
    expect(new Set(optionTexts(account(wrapper))).size).toBe(optionTexts(account(wrapper)).length)

    const deposit = account(wrapper).element.value
    const cash = account(wrapper).findAll('option').find((option) => option.text() === '現金')
    if (cash === undefined) throw new Error('「現金」の選択肢がない')
    await account(wrapper).setValue(cash.element.value)
    expect(subNames()).toHaveLength(0)
    expect(exampleText(wrapper)).toContain('未払金/Aカード／現金」です。')

    await account(wrapper).setValue(deposit)
    expect(selectedText(subAccount(wrapper))).toBe(optionTexts(subAccount(wrapper))[0])
    expect(exampleText(wrapper)).toContain('未払金/Aカード／普通預金/A銀行」です。')
  })

  it('今の口座が候補に無い（仕訳で使っていない、表示しない補助科目）ときは、候補の後ろに出し、勘定科目を変えて戻すと、候補のいちばん上にする', async () => {
    const HIDDEN_ID = 'hidden-bank'
    const withHiddenBank = <T extends Account>(accounts: readonly T[]): T[] =>
      accounts.map((item) =>
        item.id === ACCOUNT.ordinaryDeposit ? { ...item, subAccounts: [{ ...item.subAccounts[0], id: HIDDEN_ID, name: 'C銀行', kana: 'CGINKOU', visible: false }, ...item.subAccounts] } : item,
      )
    const { wrapper } = await mountCardSettingPage({
      editYear: (year) => ({ ...year, accounts: withHiddenBank(year.accounts) }),
      editOffice: (office) => ({
        ...office,
        accounts: withHiddenBank(office.accounts),
        cards: office.cards.map((card) => (isBookCard(card) ? { ...card, payFrom: { ...card.payFrom, subAccountId: HIDDEN_ID } } : card)),
      }),
    })
    expect(selectedText(subAccount(wrapper))).toBe('C銀行')
    expect(optionTexts(subAccount(wrapper))).toEqual(['A銀行', 'B銀行', 'C銀行'])
    expect(optionTexts(account(wrapper))[0]).toBe('現金')

    const cash = account(wrapper).findAll('option').find((option) => option.text() === '現金')
    if (cash === undefined) throw new Error('「現金」の選択肢がない')
    await account(wrapper).setValue(cash.element.value)
    await account(wrapper).setValue(ACCOUNT.ordinaryDeposit)
    expect(selectedText(subAccount(wrapper))).toBe('A銀行')
  })

  it('支払いの月は「翌月・翌々月・当月」の順、土日祝のときは「次の平日・前の平日」、締め日は「月末・5日・10日・15日・20日・25日」', async () => {
    const { wrapper } = await mountCardSettingPage()

    expect(optionTexts(payMonth(wrapper))).toEqual(['翌月', '翌々月', '当月'])
    expect(optionTexts(holiday(wrapper))).toEqual(['次の平日', '前の平日'])
    expect(optionTexts(closing(wrapper))).toEqual(['月末', '5日', '10日', '15日', '20日', '25日'])
  })

  it('帳簿にない口座のカードは、締め日・支払日の欄を押せず、仕訳が1本だけになることを出す', async () => {
    const { wrapper } = await mountCardSettingPage()
    await press('2', { metaKey: true })

    expect(settingForm(wrapper).attributes('aria-label')).toBe('Bカードの設定')
    expect(payFromRadio(wrapper, '帳簿にない口座（個人の口座）').element.checked).toBe(true)
    expect([account(wrapper), closing(wrapper), payMonth(wrapper), payDay(wrapper), holiday(wrapper)].map((field) => field.attributes('disabled') !== undefined)).toEqual([
      true,
      true,
      true,
      true,
      true,
    ])
    expect(exampleText(wrapper)).toBe('仕訳は、利用した日に「経費／事業主借」の1本だけです。')
  })
})

describe('カードを追加する', () => {
  it('「＋ カードを追加」で、名前が空の欄を出す。保存すると一覧に加わり、未払金の下に同じ名前の補助科目ができる', async () => {
    const { wrapper, store } = await mountCardSettingPage()

    await startAdding(wrapper)
    expect(settingForm(wrapper).attributes('aria-label')).toBe('新しいカードの設定')
    expect(name(wrapper).element.value).toBe('')
    expect([selectedText(closing(wrapper)), selectedText(payMonth(wrapper)), payDay(wrapper).element.value]).toEqual(['月末', '翌月', '27'])
    // 足している間は、削除のボタンを出さない
    expect(hasClickable(settingForm(wrapper), 'このカードを削除')).toBe(false)

    await name(wrapper).setValue('Cカード')
    await save(wrapper)
    await settle(store)

    // 口座の初めの値は、「普通預金」のいちばん上の補助科目
    expect(settingCardList(wrapper)).toEqual(['Aカード普通預金/A銀行', 'Bカード個人の口座', 'Cカード普通預金/A銀行'])
    expect(settingForm(wrapper).attributes('aria-label')).toBe('Cカードの設定')
    const added = store.office.value?.cards.find((card) => card.name === 'Cカード')
    expect(added).toMatchObject({ closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' })
    const unpaid = store.year.value?.accounts.find((item) => item.name === '未払金')
    expect(unpaid?.subAccounts.find((sub) => sub.id === added?.unpaidSubAccountId)?.name).toBe('Cカード')
  })

  it('足したカードは、⌘Z で取り消せる（補助科目も一緒に戻る）', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    await addUnusedCard(wrapper)

    await press('z', { metaKey: true })
    await settle(store)

    expect(settingCardList(wrapper)).toEqual(['Aカード普通預金/A銀行', 'Bカード個人の口座'])
    expect(store.year.value?.accounts.find((item) => item.name === '未払金')?.subAccounts.map((sub) => sub.name)).not.toContain('Cカード')
  })

  it('名前が空・同じ名前のカードがあるときは保存せず、理由を名前の欄の下に出す', async () => {
    const { wrapper, store } = await mountCardSettingPage()

    await startAdding(wrapper)
    await save(wrapper)
    expect(alertTexts(wrapper)).toEqual(['名前を入れてください'])

    await name(wrapper).setValue('Aカード')
    // 欄を変えると、前の理由は消える
    expect(alertTexts(wrapper)).toEqual([])
    await save(wrapper)
    expect(alertTexts(wrapper)).toEqual(['同じ名前の補助科目があります'])

    await name(wrapper).setValue('Bカード')
    await save(wrapper)
    expect(alertTexts(wrapper)).toEqual(['同じ名前のカードがあります'])
    expect(store.office.value?.cards).toHaveLength(2)
  })
})

// Issue 旧#73 の2「出すとき」と、保存のボタンの5画面の決まり（要件定義.md 3章）。支払日の間違いは、打っている途中には何も出さず、
// 欄を離れたときは赤い枠だけにし、理由の文は「保存」を押したときに出す。空のとき（足りない欄）は、「保存」を押すまで枠も文も出さない。
// 間違いの値でも「保存」を押せ、押しても保存しない
describe('支払日を断る', () => {
  // 支払日の欄に入って打つ（打っている途中）
  async function typePayDay(wrapper: VueWrapper, value: string): Promise<void> {
    payDay(wrapper).element.focus()
    await payDay(wrapper).setValue(value)
  }

  // 支払日の欄を離れる（フォーカスがほかへ移る）
  async function leavePayDay(wrapper: VueWrapper): Promise<void> {
    payDay(wrapper).element.blur()
    await flushPromises()
  }

  it('1から31の数字でないときは、打っている間は何も出さず、欄を離れると赤い枠だけにし、「保存」を押すと理由を出して保存しない。例の中身は空にして、ボタンは残す', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    const before = JSON.stringify(store.office.value?.cards)

    await typePayDay(wrapper, '0')
    expect(alertTexts(wrapper)).toEqual([])
    expect(payDay(wrapper).classes()).not.toContain('has-error')
    expect(isDisabled(wrapper, '保存')).toBe(false)

    await leavePayDay(wrapper)
    expect(alertTexts(wrapper)).toEqual([])
    expect(payDay(wrapper).classes()).toContain('has-error')
    expect(payDay(wrapper).attributes('aria-invalid')).toBe('true')
    expect(payDay(wrapper).attributes('aria-describedby')).toBeUndefined()
    expect(isDisabled(wrapper, '保存')).toBe(false)
    expect(isDisabled(wrapper, '取り消し')).toBe(false)
    // 「この設定だと」の題名と箱は残り、中身だけが空になる（下のボタンの位置を動かさない）
    expect(textOf(settingForm(wrapper).get('.example'))).toBe('この設定だと')
    expect(exampleText(wrapper)).toBe('')

    await click(button(wrapper, '保存'))
    await settle(store)
    expect(alertTexts(wrapper)).toEqual(['支払日は1から31の数字で入れてください'])
    expect(wrapper.findAll('[role="alert"]').map((alert) => alert.classes())).toEqual([expect.arrayContaining(['error-text'])])
    expect(payDay(wrapper).classes()).toContain('has-error')
    expect(JSON.stringify(store.office.value?.cards)).toBe(before)

    // 同じ欄に戻って打ち始めると消え、離れても赤い枠だけ
    await typePayDay(wrapper, '32')
    expect(alertTexts(wrapper)).toEqual([])
    expect(payDay(wrapper).classes()).not.toContain('has-error')
    await leavePayDay(wrapper)
    expect(alertTexts(wrapper)).toEqual([])
    expect(payDay(wrapper).classes()).toContain('has-error')

    await typePayDay(wrapper, '10')
    expect(alertTexts(wrapper)).toEqual([])
    await leavePayDay(wrapper)
    expect(alertTexts(wrapper)).toEqual([])
    expect(payDay(wrapper).classes()).not.toContain('has-error')
    expect(exampleText(wrapper)).toContain('12/12に利用→1/10（金）に引き落とし')
  })

  it('支払日を断っている間は、例を空にする。断らなくなると、また出す', async () => {
    const { wrapper } = await mountCardSettingPage()
    const note = '仕訳は、利用した日に「経費／未払金/Aカード」、引き落としの日に「未払金/Aカード／普通預金/A銀行」です。'
    expect(exampleText(wrapper)).toContain(note)

    await typePayDay(wrapper, '40')
    expect(exampleText(wrapper)).toBe('')

    await typePayDay(wrapper, '')
    expect(exampleText(wrapper)).toBe('')

    await typePayDay(wrapper, '10')
    expect(exampleText(wrapper)).toContain(note)
  })

  it('足しているカードで、名前が空・支払日が間違いのまま「保存」を押すと、2つの欄の下に理由を出し、カードを足さない', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    await startAdding(wrapper)
    await typePayDay(wrapper, '0')
    await leavePayDay(wrapper)
    expect(isDisabled(wrapper, '保存')).toBe(false)

    await click(button(wrapper, '保存'))
    await settle(store)

    expect(alertTexts(wrapper)).toEqual(['名前を入れてください', '支払日は1から31の数字で入れてください'])
    expect(name(wrapper).classes()).toContain('has-error')
    expect(payDay(wrapper).classes()).toContain('has-error')
    expect(store.office.value?.cards).toHaveLength(2)
    expect(settingForm(wrapper).attributes('aria-label')).toBe('新しいカードの設定')
  })

  // Issue 旧#73 の「仮に決めたこと」の1（案A）。足りない欄があっても「保存」を押せる。押したときに理由を出し、保存しない（資産管理台帳と同じ動き）
  it('空にしたとき（足りない欄）は、理由をまだ出さず、「保存」を押せる。欄を離れても出さない', async () => {
    const { wrapper } = await mountCardSettingPage()

    await typePayDay(wrapper, '')
    expect(alertTexts(wrapper)).toEqual([])
    expect(isDisabled(wrapper, '保存')).toBe(false)

    await leavePayDay(wrapper)
    expect(alertTexts(wrapper)).toEqual([])
    expect(payDay(wrapper).classes()).not.toContain('has-error')
    expect(isDisabled(wrapper, '保存')).toBe(false)
  })

  it('空のまま「保存」を押すと、支払日の欄の下に理由を出して赤い枠にし、保存しない', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    const before = JSON.stringify(store.office.value?.cards)

    await typePayDay(wrapper, '')
    await click(button(wrapper, '保存'))
    await settle(store)

    expect(alertTexts(wrapper)).toEqual(['支払日は1から31の数字で入れてください'])
    expect(payDay(wrapper).classes()).toContain('has-error')
    expect(payDay(wrapper).attributes('aria-describedby')).toBe(settingForm(wrapper).get('.pay-reason [role="alert"]').attributes('id'))
    expect(JSON.stringify(store.office.value?.cards)).toBe(before)
  })

  it('空のまま押して出た理由は、支払日を入れると消え、そのまま保存できる', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    await typePayDay(wrapper, '')
    await click(button(wrapper, '保存'))
    expect(alertTexts(wrapper)).toEqual(['支払日は1から31の数字で入れてください'])

    await typePayDay(wrapper, '10')
    expect(alertTexts(wrapper)).toEqual([])
    await click(button(wrapper, '保存'))
    await settle(store)

    expect(store.office.value?.cards[0]).toMatchObject({ payDay: 10 })
  })

  it('足しているカードで、名前と支払日がどちらも空のまま「保存」を押すと、2つの欄の下に理由を出し、カードを足さない', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    await startAdding(wrapper)
    await typePayDay(wrapper, '')
    await leavePayDay(wrapper)
    expect(alertTexts(wrapper)).toEqual([])
    expect(isDisabled(wrapper, '保存')).toBe(false)

    await click(button(wrapper, '保存'))
    await settle(store)

    expect(alertTexts(wrapper)).toEqual(['名前を入れてください', '支払日は1から31の数字で入れてください'])
    expect(name(wrapper).classes()).toContain('has-error')
    expect(payDay(wrapper).classes()).toContain('has-error')
    expect(store.office.value?.cards).toHaveLength(2)
    expect(settingForm(wrapper).attributes('aria-label')).toBe('新しいカードの設定')
  })

  // 名前の欄に入って打つ（打っている途中）
  async function typeName(wrapper: VueWrapper, value: string): Promise<void> {
    name(wrapper).element.focus()
    await name(wrapper).setValue(value)
  }

  // 名前の欄を離れる
  async function leaveName(wrapper: VueWrapper): Promise<void> {
    name(wrapper).element.blur()
    await flushPromises()
  }

  it('名前の先頭が記号で、支払日も間違いのときは、打っている間は何も出さず、欄を離れると赤い枠だけにし、「保存」を押すと2つの欄の下に理由を出して保存しない', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    const before = JSON.stringify(store.office.value?.cards)

    await typeName(wrapper, '=カード')
    expect(alertTexts(wrapper)).toEqual([])
    expect(name(wrapper).classes()).not.toContain('has-error')
    expect(name(wrapper).attributes('aria-invalid')).toBeUndefined()

    await leaveName(wrapper)
    expect(alertTexts(wrapper)).toEqual([])
    expect(name(wrapper).classes()).toContain('has-error')
    expect(name(wrapper).attributes('aria-invalid')).toBe('true')
    expect(name(wrapper).attributes('aria-describedby')).toBeUndefined()

    await typePayDay(wrapper, '0')
    await leavePayDay(wrapper)
    expect(alertTexts(wrapper)).toEqual([])
    expect(isDisabled(wrapper, '保存')).toBe(false)

    await click(button(wrapper, '保存'))
    await settle(store)
    expect(alertTexts(wrapper)).toEqual(['名前の先頭に「=」は使えません', '支払日は1から31の数字で入れてください'])
    expect(name(wrapper).classes()).toContain('has-error')
    expect(name(wrapper).attributes('aria-invalid')).toBe('true')
    expect(settingForm(wrapper).get('.reason[role="alert"]').attributes('id')).toBeTruthy()
    expect(name(wrapper).attributes('aria-describedby')).toBe(settingForm(wrapper).get('.reason[role="alert"]').attributes('id'))
    expect(JSON.stringify(store.office.value?.cards)).toBe(before)

    // 名前を打ち直すと、名前の理由だけが消え、支払日の理由は残る
    await typeName(wrapper, 'Aカード')
    expect(alertTexts(wrapper)).toEqual(['支払日は1から31の数字で入れてください'])
    expect(name(wrapper).classes()).not.toContain('has-error')
    expect(name(wrapper).attributes('aria-describedby')).toBeUndefined()
  })

  it.each([
    { label: '先頭が記号', value: '=カード', message: '名前の先頭に「=」は使えません' },
    { label: '30文字を超える', value: 'あ'.repeat(31), message: '名前は30文字まで入れられます' },
  ])('名前が$label・支払日が空のまま「保存」を押すと、2つの欄の下に理由を出し、保存しない', async ({ value, message }) => {
    const { wrapper, store } = await mountCardSettingPage()
    const before = JSON.stringify(store.office.value?.cards)
    await typeName(wrapper, value)
    await leaveName(wrapper)
    await typePayDay(wrapper, '')
    await leavePayDay(wrapper)

    await click(button(wrapper, '保存'))
    await settle(store)

    expect(alertTexts(wrapper)).toEqual([message, '支払日は1から31の数字で入れてください'])
    expect(JSON.stringify(store.office.value?.cards)).toBe(before)
  })

  // 名前がほかのカード・補助科目と重なるかは、core の editCards が決める。保存せずに調べ、ほかの名前の間違いと同じときに出す
  it.each([
    { label: '帳簿にある口座のカードと同じ名前・支払日が空', cardName: 'Aカード', closingDay: null, payDayText: '', messages: ['同じ名前の補助科目があります', '支払日は1から31の数字で入れてください'] },
    { label: '帳簿にない口座のカードと同じ名前・支払日が1から31でない', cardName: 'Bカード', closingDay: null, payDayText: '40', messages: ['同じ名前のカードがあります', '支払日は1から31の数字で入れてください'] },
    { label: '帳簿にない口座のカードと同じ名前・当月20日締めで支払日が10日', cardName: 'Bカード', closingDay: '20', payDayText: '10', messages: ['同じ名前のカードがあります', '当月の支払日は、締め日より後の日にしてください'] },
  ])('足しているカードで、名前が重なるとき（$label）は、欄を離れると赤い枠だけにし、「保存」を押すと、2つの欄の下に理由を出し、カードを足さない', async ({ cardName, closingDay, payDayText, messages }) => {
    const { wrapper, store } = await mountCardSettingPage()
    await startAdding(wrapper)
    const before = { office: store.office.value, year: store.year.value }
    // 打っている間は何も出さず、欄を離れると赤い枠と aria-invalid だけ
    await typeName(wrapper, cardName)
    expect(alertTexts(wrapper)).toEqual([])
    expect(name(wrapper).classes()).not.toContain('has-error')
    expect(name(wrapper).attributes('aria-invalid')).toBeUndefined()
    await leaveName(wrapper)
    expect(alertTexts(wrapper)).toEqual([])
    expect(name(wrapper).classes()).toContain('has-error')
    expect(name(wrapper).attributes('aria-invalid')).toBe('true')
    expect(name(wrapper).attributes('aria-describedby')).toBeUndefined()
    expect(store.office.value).toBe(before.office)
    expect(store.year.value).toBe(before.year)
    if (closingDay !== null) {
      await closing(wrapper).setValue(closingDay)
      await payMonth(wrapper).setValue('0')
    }
    await typePayDay(wrapper, payDayText)
    await leavePayDay(wrapper)

    await click(button(wrapper, '保存'))
    await settle(store)

    expect(alertTexts(wrapper)).toEqual(messages)
    expect(name(wrapper).classes()).toContain('has-error')
    expect(name(wrapper).attributes('aria-invalid')).toBe('true')
    expect(name(wrapper).attributes('aria-describedby')).toBe(settingForm(wrapper).get('.reason[role="alert"]').attributes('id'))
    expect(store.office.value).toBe(before.office)
    expect(store.year.value).toBe(before.year)
    expect(settingForm(wrapper).attributes('aria-label')).toBe('新しいカードの設定')

    // 重ならない名前にすると、離れても枠は付かず、押しても支払日の理由だけが残る
    await typeName(wrapper, 'Cカード')
    await leaveName(wrapper)
    expect(name(wrapper).classes()).not.toContain('has-error')
    await click(button(wrapper, '保存'))
    await settle(store)
    expect(alertTexts(wrapper)).toEqual([messages[1]])
    expect(store.office.value).toBe(before.office)
  })

  it('押して出た名前の重なりの理由は、支払日だけを打ち直しても残り、名前を打ち直すと消える', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    await startAdding(wrapper)
    const before = { office: store.office.value, year: store.year.value }
    await typeName(wrapper, 'Bカード')
    await leaveName(wrapper)
    await closing(wrapper).setValue('20')
    await payMonth(wrapper).setValue('0')
    await typePayDay(wrapper, '10')
    await leavePayDay(wrapper)
    await click(button(wrapper, '保存'))
    await settle(store)
    expect(alertTexts(wrapper)).toEqual(['同じ名前のカードがあります', '当月の支払日は、締め日より後の日にしてください'])

    await typePayDay(wrapper, '25')
    expect(alertTexts(wrapper)).toEqual(['同じ名前のカードがあります'])
    expect(name(wrapper).classes()).toContain('has-error')
    expect(name(wrapper).attributes('aria-invalid')).toBe('true')
    expect(settingForm(wrapper).get('.reason[role="alert"]').attributes('id')).toBeTruthy()
    expect(name(wrapper).attributes('aria-describedby')).toBe(settingForm(wrapper).get('.reason[role="alert"]').attributes('id'))
    await leavePayDay(wrapper)
    expect(alertTexts(wrapper)).toEqual(['同じ名前のカードがあります'])

    await typeName(wrapper, 'Cカード')
    expect(alertTexts(wrapper)).toEqual([])
    expect(name(wrapper).classes()).not.toContain('has-error')
    expect(store.office.value).toBe(before.office)
    expect(store.year.value).toBe(before.year)
  })

  it('帳簿にない口座を選んだ足しているカードで、ほかのカードと同じ名前を打って欄を離れると、赤い枠と aria-invalid だけを出す', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    await startAdding(wrapper)
    await payFromRadio(wrapper, '帳簿にない口座（個人の口座）').setValue(true)
    const before = { office: store.office.value, year: store.year.value }

    await typeName(wrapper, 'Aカード')
    expect(name(wrapper).classes()).not.toContain('has-error')
    await leaveName(wrapper)

    expect(alertTexts(wrapper)).toEqual([])
    expect(name(wrapper).classes()).toContain('has-error')
    expect(name(wrapper).attributes('aria-invalid')).toBe('true')
    expect(name(wrapper).attributes('aria-describedby')).toBeUndefined()
    expect(store.office.value).toBe(before.office)
    expect(store.year.value).toBe(before.year)
  })

  it('当月20日締めで、帳簿にない口座のカードと同じ名前のとき、支払日を締め日より後にして押すと、保存のときの同じ名前の理由が出る', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    await startAdding(wrapper)
    await typeName(wrapper, 'Bカード')
    await closing(wrapper).setValue('20')
    await payMonth(wrapper).setValue('0')
    await typePayDay(wrapper, '25')

    await click(button(wrapper, '保存'))
    await settle(store)

    expect(alertTexts(wrapper)).toEqual(['同じ名前のカードがあります'])
    expect(store.office.value?.cards).toHaveLength(2)
  })

  // 未払金の補助科目「家賃」（カードが使っていない）を足す
  function addUnpaidSubAccount(store: Awaited<ReturnType<typeof mountCardSettingPage>>['store']): void {
    const unpaid = store.year.value?.accounts.find((item) => item.role === 'unpaid')
    if (unpaid === undefined) throw new Error('未払金がない')
    expect(store.changeAccounts({ type: 'addSubAccount', accountId: unpaid.id, name: '家賃', kana: '', opening: 0 })).toEqual({ ok: true })
  }

  it('保存済みのカードの名前を、別の未払金の補助科目と同じ名前に変え、支払日も間違いのまま「保存」を押すと、2つの欄の下に理由を出し、カードも補助科目も変えない', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    addUnpaidSubAccount(store)
    await flushPromises()
    const before = { office: store.office.value, year: store.year.value }

    await typeName(wrapper, '家賃')
    expect(name(wrapper).classes()).not.toContain('has-error')
    await leaveName(wrapper)
    // 欄を離れると、赤い枠と aria-invalid だけ
    expect(alertTexts(wrapper)).toEqual([])
    expect(name(wrapper).classes()).toContain('has-error')
    expect(name(wrapper).attributes('aria-invalid')).toBe('true')
    expect(name(wrapper).attributes('aria-describedby')).toBeUndefined()
    await typePayDay(wrapper, '40')
    await leavePayDay(wrapper)
    await click(button(wrapper, '保存'))
    await settle(store)

    expect(alertTexts(wrapper)).toEqual(['同じ名前の補助科目があります', '支払日は1から31の数字で入れてください'])
    expect(store.office.value).toBe(before.office)
    expect(store.year.value).toBe(before.year)

    // 重ならない名前にすると、離れても枠は付かず、支払日の理由だけが残る
    await typeName(wrapper, 'Dカード')
    await leaveName(wrapper)
    expect(name(wrapper).classes()).not.toContain('has-error')
    await click(button(wrapper, '保存'))
    await settle(store)
    expect(alertTexts(wrapper)).toEqual(['支払日は1から31の数字で入れてください'])
    expect(store.office.value).toBe(before.office)
  })

  it('足しているカードで、カードが使っていない未払金の補助科目と同じ名前・支払日が空のまま「保存」を押すと、支払日の理由だけを出す', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    addUnpaidSubAccount(store)
    await flushPromises()
    await startAdding(wrapper)
    await typeName(wrapper, '家賃')
    await typePayDay(wrapper, '')

    await click(button(wrapper, '保存'))
    await settle(store)

    expect(alertTexts(wrapper)).toEqual(['支払日は1から31の数字で入れてください'])
    expect(store.office.value?.cards).toHaveLength(2)
  })

  it('名前が30文字ちょうど・支払日が空のまま「保存」を押すと、支払日の理由だけを出し、保存しない', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    const before = JSON.stringify(store.office.value?.cards)
    await typeName(wrapper, 'あ'.repeat(30))
    await leaveName(wrapper)
    expect(name(wrapper).classes()).not.toContain('has-error')
    await typePayDay(wrapper, '')

    await click(button(wrapper, '保存'))
    await settle(store)

    expect(alertTexts(wrapper)).toEqual(['支払日は1から31の数字で入れてください'])
    expect(name(wrapper).classes()).not.toContain('has-error')
    expect(JSON.stringify(store.office.value?.cards)).toBe(before)
  })

  it('足しているカードで、名前が空のまま欄を離れても（足りない欄）、「保存」を押すまで赤い枠を出さない', async () => {
    const { wrapper } = await mountCardSettingPage()
    await startAdding(wrapper)
    await typeName(wrapper, '')
    await leaveName(wrapper)

    expect(alertTexts(wrapper)).toEqual([])
    expect(name(wrapper).classes()).not.toContain('has-error')
    expect(name(wrapper).attributes('aria-invalid')).toBeUndefined()
  })

  it('空のまま押して理由を出したあと、「取り消し」で戻すと、理由を出さない', async () => {
    const { wrapper } = await mountCardSettingPage()
    await typePayDay(wrapper, '')
    await click(button(wrapper, '保存'))
    expect(alertTexts(wrapper)).toEqual(['支払日は1から31の数字で入れてください'])

    await click(button(wrapper, '取り消し'))
    expect(payDay(wrapper).element.value).toBe('27')
    await typePayDay(wrapper, '')

    expect(alertTexts(wrapper)).toEqual([])
  })

  it('理由は、支払日の欄の下にいつもある入れ物の中に出す。断っていない間も入れ物は残り、中身が空になる（下の行とボタンを動かさない）', async () => {
    const { wrapper } = await mountCardSettingPage()
    // 支払日の欄の下の入れ物と、その次の「土日祝のとき」の行
    const reasonBox = () => settingForm(wrapper).get('.pay').element.nextElementSibling
    const expectBoxBeforeHoliday = () => {
      const box = reasonBox()
      expect(box?.classList.contains('pay-reason')).toBe(true)
      expect(box?.nextElementSibling?.classList.contains('holiday')).toBe(true)
      return box
    }

    expect(expectBoxBeforeHoliday()?.textContent?.trim()).toBe('')

    // 打っている間は、入れ物は残り、中身は空。欄から理由へのつながり（aria-describedby）も付けない
    await typePayDay(wrapper, '0')
    expect(expectBoxBeforeHoliday()?.textContent?.trim()).toBe('')
    expect(payDay(wrapper).attributes('aria-describedby')).toBeUndefined()

    // 離れても、赤い枠だけで、入れ物の中身は空のまま
    await leavePayDay(wrapper)
    expect(expectBoxBeforeHoliday()?.textContent?.trim()).toBe('')
    expect(payDay(wrapper).attributes('aria-describedby')).toBeUndefined()

    await click(button(wrapper, '保存'))
    const box = expectBoxBeforeHoliday()
    expect(box?.querySelector('[role="alert"]')?.textContent).toBe('支払日は1から31の数字で入れてください')
    expect(payDay(wrapper).attributes('aria-describedby')).toBe(box?.querySelector('[role="alert"]')?.id)

    await typePayDay(wrapper, '10')
    await leavePayDay(wrapper)
    expect(expectBoxBeforeHoliday()?.textContent?.trim()).toBe('')
    expect(payDay(wrapper).attributes('aria-describedby')).toBeUndefined()
  })

  it('当月払いで、支払日が締め日より後でないときは、支払日の欄を離れると赤い枠だけにし、「保存」を押すと理由を出して保存しない', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    const before = JSON.stringify(store.office.value?.cards)

    await closing(wrapper).setValue('15')
    await payMonth(wrapper).setValue('0')
    await typePayDay(wrapper, '15')
    expect(alertTexts(wrapper)).toEqual([])
    expect(isDisabled(wrapper, '保存')).toBe(false)

    await leavePayDay(wrapper)
    expect(alertTexts(wrapper)).toEqual([])
    expect(payDay(wrapper).classes()).toContain('has-error')

    await click(button(wrapper, '保存'))
    await settle(store)
    expect(alertTexts(wrapper)).toEqual(['当月の支払日は、締め日より後の日にしてください'])
    expect(JSON.stringify(store.office.value?.cards)).toBe(before)

    await typePayDay(wrapper, '25')
    await leavePayDay(wrapper)
    expect(alertTexts(wrapper)).toEqual([])
    expect(payDay(wrapper).classes()).not.toContain('has-error')
  })
})

describe('設定を変えて保存する', () => {
  it('支払日を31にすると「翌月末」になり、カードの画面の設定の行もそうなる', async () => {
    const { wrapper, store } = await mountCardSettingPage()

    await payDay(wrapper).setValue('31')
    // 2025-01-31 は金曜
    expect(exampleText(wrapper)).toContain('12/12に利用→1/31（金）に引き落とし')
    await save(wrapper)
    await settle(store)

    expect(store.office.value?.cards[0]).toMatchObject({ payDay: 31 })
    await click(clickableByName(wrapper.get('main'), 'カードの画面へ戻る'))
    expect(textOf(wrapper.get('main .setting-line'))).toBe('締め日月末支払日翌月末引き落とし口座普通預金/A銀行カードの設定')
  })

  // Issue 旧#73 の3 の例外。カードの設定は「やめる」にせず「取り消し」のまま。並びは左が「取り消し」、右が「保存」
  it('下のボタンは、左から「このカードを削除」「取り消し」「保存」', async () => {
    const { wrapper } = await mountCardSettingPage()

    const names = settingForm(wrapper)
      .findAll('button')
      .map((item) => textOf(item))
      .filter((label) => ['このカードを削除', '取り消し', 'やめる', '保存'].includes(label))
    expect(names).toEqual(['このカードを削除', '取り消し', '保存'])
  })

  it('保存済みのカードを開いただけ（何も変えていない間）は、今のまま「保存」を押せない', async () => {
    const { wrapper } = await mountCardSettingPage()

    expect(isDisabled(wrapper, '保存')).toBe(true)
    await name(wrapper).setValue('別の名前')
    expect(isDisabled(wrapper, '保存')).toBe(false)
  })

  it('「取り消し」は、打ちかけの値を捨てて、もとの値に戻す', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    expect(isDisabled(wrapper, '取り消し')).toBe(true)

    await name(wrapper).setValue('別の名前')
    await click(button(wrapper, '取り消し'))

    expect(name(wrapper).element.value).toBe('Aカード')
    expect(store.office.value?.cards[0].name).toBe('Aカード')
  })

  it('名前を変えると、未払金の補助科目の名前も同じ名前になる', async () => {
    const { wrapper, store } = await mountCardSettingPage()

    await name(wrapper).setValue('Zカード')
    await save(wrapper)
    await settle(store)

    const card = store.office.value?.cards[0]
    expect(card?.name).toBe('Zカード')
    expect(store.year.value?.accounts.find((item) => item.name === '未払金')?.subAccounts.find((sub) => sub.id === card?.unpaidSubAccountId)?.name).toBe('Zカード')
    expect(settingForm(wrapper).attributes('aria-label')).toBe('Zカードの設定')
  })
})

describe('利用を入れたカード', () => {
  it('口座の種類を切り替える側のラジオボタンを押せなくし、理由の文を出す', async () => {
    const { wrapper } = await mountCardSettingPage()

    expect(payFromRadio(wrapper, '帳簿にある口座（事業用）').attributes('disabled')).toBeUndefined()
    expect(payFromRadio(wrapper, '帳簿にない口座（個人の口座）').attributes('disabled')).toBeDefined()
    expect(textOf(settingForm(wrapper))).toContain('利用を入れたカードは、帳簿にある口座と帳簿にない口座を切り替えられません。')

    await press('2', { metaKey: true })
    expect(payFromRadio(wrapper, '帳簿にある口座（事業用）').attributes('disabled')).toBeDefined()
    expect(payFromRadio(wrapper, '帳簿にない口座（個人の口座）').attributes('disabled')).toBeUndefined()
  })

  it('「このカードを削除」を押せなくし、理由の文を出す', async () => {
    const { wrapper } = await mountCardSettingPage()

    expect(isDisabled(wrapper, 'このカードを削除')).toBe(true)
    expect(textOf(settingForm(wrapper))).toContain('仕訳で使っているカードは削除できません。')
  })
})

describe('利用の無いカード', () => {
  it('口座の種類を切り替えられ、理由の文は出ない。「このカードを削除」は確認の窓を出さずに消し、⌘Z で戻る', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    await addUnusedCard(wrapper)
    await settle(store)

    expect(payFromRadio(wrapper, '帳簿にない口座（個人の口座）').attributes('disabled')).toBeUndefined()
    expect(textOf(settingForm(wrapper))).not.toContain('切り替えられません')
    expect(textOf(settingForm(wrapper))).not.toContain('削除できません')
    expect(isDisabled(wrapper, 'このカードを削除')).toBe(false)

    await click(button(wrapper, 'このカードを削除'))
    await settle(store)
    expect(openNoticeDialog()).toBeNull()
    expect(store.office.value?.cards.map((card) => card.name)).toEqual(['Aカード', 'Bカード'])
    expect(store.year.value?.accounts.find((item) => item.name === '未払金')?.subAccounts.map((sub) => sub.name)).not.toContain('Cカード')

    await press('z', { metaKey: true })
    await settle(store)
    expect(store.office.value?.cards.map((card) => card.name)).toEqual(['Aカード', 'Bカード', 'Cカード'])
  })

  // 支払日が初めの値（27日）と違うカード。帳簿の2つのファイルを順に置き換える途中でも、名前の重なりを調べて落ちない
  it('支払日が31日のカードも、「このカードを削除」で消し、1回の ⌘Z でカードと補助科目が戻る', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    await startAdding(wrapper)
    await name(wrapper).setValue('Cカード')
    await payDay(wrapper).setValue('31')
    await save(wrapper)
    await settle(store)
    const unpaidSubNames = () => store.year.value?.accounts.find((item) => item.name === '未払金')?.subAccounts.map((sub) => sub.name)
    expect(store.office.value?.cards.find((card) => card.name === 'Cカード')).toMatchObject({ payDay: 31 })

    await click(button(wrapper, 'このカードを削除'))
    await settle(store)
    expect(store.office.value?.cards.map((card) => card.name)).toEqual(['Aカード', 'Bカード'])
    expect(unpaidSubNames()).not.toContain('Cカード')

    await press('z', { metaKey: true })
    await settle(store)
    expect(store.office.value?.cards.map((card) => card.name)).toEqual(['Aカード', 'Bカード', 'Cカード'])
    expect(store.office.value?.cards.find((card) => card.name === 'Cカード')).toMatchObject({ payDay: 31 })
    expect(unpaidSubNames()).toContain('Cカード')
  })

  it('支払日を31日にして足したカードも、⌘Z で取り消せる（補助科目も一緒に戻る）', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    await startAdding(wrapper)
    await name(wrapper).setValue('Cカード')
    await payDay(wrapper).setValue('31')
    await save(wrapper)
    await settle(store)
    expect(store.office.value?.cards.find((card) => card.name === 'Cカード')).toMatchObject({ payDay: 31 })

    await press('z', { metaKey: true })
    await settle(store)

    expect(settingCardList(wrapper)).toEqual(['Aカード普通預金/A銀行', 'Bカード個人の口座'])
    expect(store.year.value?.accounts.find((item) => item.name === '未払金')?.subAccounts.map((sub) => sub.name)).not.toContain('Cカード')
  })

  it('帳簿にない口座へ切り替えて保存すると、未払金の補助科目を持たないカードになる', async () => {
    const { wrapper, store } = await mountCardSettingPage()
    await addUnusedCard(wrapper)

    await payFromRadio(wrapper, '帳簿にない口座（個人の口座）').setValue(true)
    expect(exampleText(wrapper)).toBe('仕訳は、利用した日に「経費／事業主借」の1本だけです。')
    await save(wrapper)
    await settle(store)

    expect(store.office.value?.cards.find((card) => card.name === 'Cカード')).toMatchObject({ payFrom: { type: 'private' }, unpaidSubAccountId: null, closingDay: null })
    expect(settingCardList(wrapper).at(-1)).toBe('Cカード個人の口座')
  })
})

describe('確定した年度', () => {
  it('欄とボタンをすべて押せなくする', async () => {
    const { wrapper } = await mountCardSettingPage({ editYear: closeSampleYear })

    const fields = settingForm(wrapper).findAll('input, select')
    expect(fields.length).toBeGreaterThan(0)
    expect(fields.every((field) => field.attributes('disabled') !== undefined)).toBe(true)
    expect(['このカードを削除', '取り消し', '保存'].map((label) => isDisabled(wrapper, label))).toEqual([true, true, true])
    expect(clickableByName(wrapper.get('nav[aria-label="カードの一覧"]'), '＋ カードを追加').attributes('disabled')).toBeDefined()
  })

  // 足す操作も「取り消し」もできない画面なので、足す欄を残さない
  it('カードの画面の「＋」で足す欄を開いても、ほかのタブへ移って戻ると、登録済みのカードの設定を出す', async () => {
    const { wrapper } = await mountCardPage({ editYear: closeSampleYear })
    await click(clickableByName(wrapper.get('main'), 'カードを追加'))
    expect(settingForm(wrapper).attributes('aria-label')).toBe('新しいカードの設定')

    await leaveAndReturn(wrapper)

    expect(settingForm(wrapper).attributes('aria-label')).toBe('Aカードの設定')
  })
})
