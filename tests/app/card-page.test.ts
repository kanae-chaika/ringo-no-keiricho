// @vitest-environment happy-dom
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OfficeFile, YearFile } from '@core/model'
import { activeFieldName, alertTexts, candidateTexts, clickRow, focusField, isDraftRow, press, settle, typeAndTab, typeText } from './cashbookInput'
import {
  cardFieldIn,
  cardRowByColumn,
  cardRowByText,
  cardRows,
  editingCardRow,
  focusNewCardRow,
  hasEditingCardRow,
  journalRows,
  leaveCardTable,
  mountCardPage,
  newCardRow,
  planOf,
  planRows,
  selectCardTab,
  settingForm,
  summaryOf,
} from './cardPage'
import { click, clickableByName, hasClickable, selectedTabName, tabs, textOf } from './mountApp'
import { LINE_TITLE, expectDeleteDialogForm, requireDeleteDialog } from './deleteConfirm'
import { clickInDialog, openNoticeDialog } from './procedures'
import { closeSampleYear } from './transferLedger'
import { choosePeriod } from './transferPage'

enableAutoUnmount(afterEach)

// カードの画面（要件定義.md 5.2、docs/design/Card.dc.html）。
// 見本の帳簿（2024年度、今日は 2024-12-12）の Aカード には 3/5 の利用（サーバー代 1,320円。4/30 に引き落とし済み）、
// Bカード（帳簿にない口座）には 7/15 の利用（インク 880円）と、入力途中の行（8/2。勘定科目と金額なし）がある。

const withoutCards = (office: OfficeFile): OfficeFile => ({ ...office, cards: [] })
const withoutCardRows = (year: YearFile): YearFile => ({
  ...year,
  cardUses: [],
  vouchers: year.vouchers.filter((voucher) => voucher.kind !== 'cardUse' && voucher.kind !== 'cardPayment'),
})

const mainText = (wrapper: Parameters<typeof cardRows>[0]): string => textOf(wrapper.get('main'))

describe('カードの画面の表示', () => {
  it('カードごとのタブ、設定の行、利用の行、引き落としの予定、自動で作る仕訳が出る', async () => {
    const { wrapper } = await mountCardPage()

    expect(tabs(wrapper).map((tab) => textOf(tab))).toEqual(['⌘1Aカード', '⌘2Bカード'])
    expect(selectedTabName(wrapper)).toBe('⌘1Aカード')
    expect(textOf(wrapper.get('main .setting-line'))).toBe('締め日月末支払日翌月27日引き落とし口座普通預金/A銀行カードの設定')
    expect(cardRowByColumn(cardRowByText(wrapper, 'サーバー代'))).toEqual({
      番号: '4',
      利用日: '3/5',
      勘定科目: '通信費',
      補助科目: '電話',
      摘要: 'サーバー代',
      金額: '1,320',
      引き落とし日: '4/30',
    })
    // 4/27 は土曜、4/29 は祝日（昭和の日）なので、次の平日の 4/30（火）
    expect(planRows(wrapper)).toEqual(['4/30（火）3月の利用1件1,320済み'])
    expect(textOf(planOf(wrapper))).toContain('引き落とし日に、出納帳（普通預金/A銀行）へ1行で入ります。')
    expect(journalRows(wrapper)).toEqual([
      ['3/5', '通信費/電話', '1,320', '未払金/Aカード', '1,320', ''],
      ['4/30', '未払金/Aカード', '1,320', '普通預金/A銀行', '1,320', 'Aカード'],
    ])
  })

  it('見出しの数字は、期間が1年なら「1年の利用」、月なら「N月の利用」。次の引き落としが無ければ「—」', async () => {
    const { wrapper } = await mountCardPage()

    expect(summaryOf(wrapper)).toEqual({ '1年の利用': '1,320', 未払いの残高: '0', 次の引き落とし: '—' })

    await choosePeriod(wrapper, '3月')
    expect(summaryOf(wrapper)).toEqual({ '3月の利用': '1,320', 未払いの残高: '0', 次の引き落とし: '—' })

    await choosePeriod(wrapper, '5月')
    expect(summaryOf(wrapper)).toEqual({ '5月の利用': '0', 未払いの残高: '0', 次の引き落とし: '—' })
    // 5月の利用は無いので、表には新しい行だけが残る
    expect(cardRows(wrapper)).toHaveLength(1)
  })

  it('帳簿にない口座のカードは、設定の行と予定の箱に、引き落としの仕訳を作らないことを出す', async () => {
    const { wrapper } = await mountCardPage()
    await selectCardTab(wrapper, 'Bカード')

    expect(textOf(wrapper.get('main .setting-line'))).toBe('帳簿にない口座から引き落としカードの設定')
    expect(textOf(planOf(wrapper))).toBe('引き落としの予定帳簿にない口座から落ちるので、引き落としの仕訳は作りません。')
    expect(summaryOf(wrapper)).toEqual({ '1年の利用': '880', 未払いの残高: '—', 次の引き落とし: '—' })
    expect(cardRowByColumn(cardRowByText(wrapper, 'インク'))).toMatchObject({ 利用日: '7/15', 勘定科目: '消耗品費', 金額: '880', 引き落とし日: '' })
  })

  it('入力途中の行は赤くして、足りない欄の名前を行の下に出す', async () => {
    const { wrapper } = await mountCardPage()
    await selectCardTab(wrapper, 'Bカード')

    const draft = cardRows(wrapper).find((row) => row.classList.contains('draft'))
    expect(draft).toBeDefined()
    expect(cardRowByColumn(draft!)['利用日']).toBe('8/2')
    expect(alertTexts(wrapper)).toEqual(['勘定科目・金額を入れてください'])
  })

  it('カードが1件も無いときは、「カードはまだありません」と「カードの設定」のボタンだけを出す', async () => {
    const { wrapper } = await mountCardPage({ editOffice: withoutCards, editYear: withoutCardRows })

    expect(mainText(wrapper)).toBe('カード＋カードはまだありませんカードの設定')
    expect(tabs(wrapper)).toHaveLength(0)
    expect(wrapper.find('main .summary').exists()).toBe(false)

    await click(clickableByName(wrapper.get('main'), 'カードの設定'))
    expect(wrapper.get('main h1').text()).toBe('カードの設定')
    expect(settingForm(wrapper).attributes('aria-label')).toBe('新しいカードの設定')
  })
})

describe('カードの利用を入れる', () => {
  it('新しい行に利用日・勘定科目・金額を入れて離れると、表・引き落としの予定・自動で作る仕訳に出る', async () => {
    const { wrapper, store } = await mountCardPage()

    await focusNewCardRow(wrapper)
    await typeAndTab('11/20')
    expect(activeFieldName()).toBe('勘定科目')
    await typeAndTab('消耗品費')
    // 消耗品費には補助科目が無いので、摘要へ進む
    expect(activeFieldName()).toBe('摘要')
    await typeAndTab('プリンター用紙')
    expect(activeFieldName()).toBe('金額')
    await typeText('3980')
    await leaveCardTable(wrapper)
    await settle(store)

    // 11月の利用は、翌月の 12/27（金）に引き落とし
    expect(cardRowByColumn(cardRowByText(wrapper, 'プリンター用紙'))).toMatchObject({
      利用日: '11/20',
      勘定科目: '消耗品費',
      補助科目: '',
      摘要: 'プリンター用紙',
      金額: '3,980',
      引き落とし日: '12/27',
    })
    expect(planRows(wrapper)).toEqual(['4/30（火）3月の利用1件1,320済み', '12/27（金）11月の利用1件3,980予定'])
    expect(summaryOf(wrapper)).toEqual({ '1年の利用': '5,300', 未払いの残高: '3,980', '次の引き落とし12/27': '3,980' })
    expect(journalRows(wrapper)).toEqual([
      ['3/5', '通信費/電話', '1,320', '未払金/Aカード', '1,320', ''],
      ['4/30', '未払金/Aカード', '1,320', '普通預金/A銀行', '1,320', 'Aカード'],
      ['11/20', '消耗品費', '3,980', '未払金/Aカード', '3,980', ''],
      // 新しく作る引き落としの仕訳の摘要は「<カードの名前>の引き落とし」（見本の 4/30 の伝票は、見本に入っている摘要のまま）
      ['12/27', '未払金/Aカード', '3,980', '普通預金/A銀行', '3,980', 'Aカードの引き落とし'],
    ])
    expect(store.year.value?.cardUses.find((use) => use.text === 'プリンター用紙')).toMatchObject({
      date: '2024-11-20',
      amount: 3980,
      payDate: '2024-12-27',
      payDateEdited: false,
      draft: false,
    })
  })

  // 保存を断られたときの文は、画面の上の赤い知らせ（ErrorNotice）に出る。ほかの ErrorNotice の文と同じく「。」を付けない
  it.each<[string, 'overLimit' | 'payDateBeforeYear', string]>([
    ['引き落としの合計が上限を超える', 'overLimit', '引き落としの合計が上限を超えるので、保存できません'],
    ['引き落とし日が年度より前になる', 'payDateBeforeYear', '引き落とし日がこの年より前になる利用があるので、保存できません'],
  ])('保存を断られたとき（%s）は、「。」の無い理由を画面の上の知らせに出す', async (_name, reason, message) => {
    const { wrapper, store } = await mountCardPage()
    const save = vi.spyOn(store, 'saveCardUse').mockReturnValue({ ok: false, reason })

    await focusNewCardRow(wrapper)
    await typeAndTab('11/20')
    await typeAndTab('消耗品費')
    await typeAndTab('プリンター用紙')
    await typeText('3980')
    await leaveCardTable(wrapper)
    await settle(store)

    expect(save).toHaveBeenCalled()
    expect(wrapper.findAll('[role="status"]').map((item) => textOf(item))).toContain(message)
    save.mockRestore()
  })

  it('12月の利用の引き落としは翌年になり、予定には翌年の日付と曜日で出る', async () => {
    const { wrapper, store } = await mountCardPage()

    await focusNewCardRow(wrapper)
    await typeAndTab('12/1')
    await typeAndTab('消耗品費')
    await typeAndTab('インク')
    await typeText('2200')
    await leaveCardTable(wrapper)
    await settle(store)

    // 2025-01-27 は月曜
    expect(cardRowByColumn(cardRowByText(wrapper, 'インク'))['引き落とし日']).toBe('1/27')
    expect(planRows(wrapper)).toEqual(['4/30（火）3月の利用1件1,320済み', '1/27（月）12月の利用1件2,200予定'])
    // 引き落としの仕訳は翌年の帳簿に入るので、この年度の「自動で作る仕訳」には利用の日の仕訳だけが増える
    expect(journalRows(wrapper).map((row) => row[0])).toEqual(['3/5', '4/30', '12/1'])
    expect(store.year.value?.vouchers.filter((voucher) => voucher.kind === 'cardPayment').map((voucher) => voucher.date)).toEqual(['2024-04-30'])
  })

  it('利用日だけを入れて離れると、入力途中の行として残り、足りない欄の名前を出す', async () => {
    const { wrapper, store } = await mountCardPage()

    await focusNewCardRow(wrapper)
    await typeText('11/20')
    await leaveCardTable(wrapper)
    await settle(store)

    const draft = cardRows(wrapper).find((row) => row.classList.contains('draft'))
    expect(cardRowByColumn(draft!)['利用日']).toBe('11/20')
    expect(alertTexts(wrapper)).toEqual(['勘定科目・金額を入れてください'])
    expect(store.year.value?.cardUses.filter((use) => use.cardId === store.office.value?.cards[0].id && use.draft)).toHaveLength(1)
    // 入力途中の行は、仕訳と引き落としの予定には入らない
    expect(planRows(wrapper)).toEqual(['4/30（火）3月の利用1件1,320済み'])
  })

  it('行に打ったまま別のカードのタブへ切り替えると、打った利用は、打ったときのカードに残る', async () => {
    const { wrapper, store } = await mountCardPage()
    const [cardA, cardB] = store.office.value?.cards ?? []
    const draftsOf = (cardId: string) => store.year.value?.cardUses.filter((use) => use.cardId === cardId && use.draft) ?? []
    const draftsOfB = draftsOf(cardB.id)

    await focusNewCardRow(wrapper)
    await typeText('11/20')
    await selectCardTab(wrapper, 'Bカード')
    await settle(store)

    expect(draftsOf(cardA.id).map((use) => use.date)).toEqual(['2024-11-20'])
    expect(draftsOf(cardB.id)).toEqual(draftsOfB)
  })

  it('帳簿にない口座のカードの利用は、利用の日の「経費 ／ 事業主借」の仕訳だけを作り、引き落とし日を出さない', async () => {
    const { wrapper, store } = await mountCardPage()
    await selectCardTab(wrapper, 'Bカード')

    await focusNewCardRow(wrapper)
    await typeAndTab('9/1')
    await typeAndTab('消耗品費')
    await typeAndTab('封筒')
    await typeText('500')
    await leaveCardTable(wrapper)
    await settle(store)

    expect(cardRowByColumn(cardRowByText(wrapper, '封筒'))).toMatchObject({ 利用日: '9/1', 勘定科目: '消耗品費', 金額: '500', 引き落とし日: '' })
    expect(journalRows(wrapper)).toEqual([
      ['7/15', '消耗品費', '880', '事業主借', '880', ''],
      ['9/1', '消耗品費', '500', '事業主借', '500', ''],
    ])
    expect(store.year.value?.vouchers.filter((voucher) => voucher.kind === 'cardPayment').map((voucher) => voucher.date)).toEqual(['2024-04-30'])
  })

  it('補助科目のある勘定科目で、補助科目を選ばずに次の欄へ進むと「補助科目を選んでください」を出す。行を離れると、足りない欄にまとめて出す', async () => {
    const { wrapper, store } = await mountCardPage()

    await focusNewCardRow(wrapper)
    await typeAndTab('11/20')
    await typeAndTab('通信費')
    expect(activeFieldName()).toBe('補助科目')
    await focusField(cardFieldIn(editingCardRow(wrapper), '摘要'))
    expect(alertTexts(wrapper)).toEqual(['補助科目を選んでください'])
    expect(isDraftRow(editingCardRow(wrapper))).toBe(true)

    // 打ち始めると理由と赤い背景が消え、直さずに離れるとまた出る
    await focusField(cardFieldIn(editingCardRow(wrapper), '補助科目'))
    expect(alertTexts(wrapper)).toEqual(['補助科目を選んでください'])
    await typeText('電')
    expect(alertTexts(wrapper)).toEqual([])
    expect(isDraftRow(editingCardRow(wrapper))).toBe(false)
    await focusField(cardFieldIn(editingCardRow(wrapper), '摘要'))
    expect(alertTexts(wrapper)).toEqual(['補助科目を選んでください'])
    expect(isDraftRow(editingCardRow(wrapper))).toBe(true)

    await leaveCardTable(wrapper)
    await settle(store)
    expect(alertTexts(wrapper)).toEqual(['補助科目・金額を入れてください'])
  })
})

// 矢印・esc は、出納帳と同じ動き（order 31行。出納帳の動きは tests/app/cashbook-input.test.ts で確かめている）。
// Bカード の表は、7/15 の「インク」の行、8/2 の入力途中の行、新しい行の順
describe('個別の按分（docs/design/Card.dc.html の金額の枠の「按分」と「事業用 85%」の印）', () => {
  it('「按分」を押して 85 を入れて行を離れると、利用の日の仕訳だけが経費と事業主貸に分かれ、行に「事業用 85%」が出る。引き落としは全額のまま', async () => {
    const { wrapper, store } = await mountCardPage()

    await focusNewCardRow(wrapper)
    await typeAndTab('11/20')
    await typeAndTab('消耗品費')
    await typeAndTab('架空の文具')
    await typeText('10000')
    const button = clickableByName(wrapper.get('main'), '按分')
    expect(button.attributes('aria-pressed')).toBe('false')
    await click(button)
    expect(activeFieldName()).toBe('事業用の割合')
    await typeText('85')
    await leaveCardTable(wrapper)
    await settle(store)

    expect(cardRowByColumn(cardRowByText(wrapper, '架空の文具'))['摘要']).toBe('架空の文具事業用85%')
    const use = store.year.value?.cardUses.find((item) => item.text === '架空の文具')
    expect(use).toMatchObject({ draft: false, amount: 10000, businessPercent: 85 })
    const voucher = store.year.value?.vouchers.find((item) => item.kind === 'cardUse' && item.origin.cardUseId === use?.id)
    expect(voucher?.lines.map((line) => [line.debit?.accountName, line.debit?.amount, line.credit?.accountName ?? null, line.credit?.amount ?? null])).toEqual([
      ['消耗品費', 8500, '未払金', 10000],
      ['事業主貸', 1500, null, null],
    ])
    expect(planRows(wrapper)).toEqual(['4/30（火）3月の利用1件1,320済み', '12/27（金）11月の利用1件10,000予定'])
  })
})

describe('表の行と、引き落としの予定・自動で作る仕訳のつながり（docs/design/Card.dc.html の設計メモ）', () => {
  const planRowClasses = (wrapper: Parameters<typeof planOf>[0]): boolean[] => planOf(wrapper).findAll('.plan-row').map((row) => row.classes().includes('shown'))
  const selectedJournalDates = (wrapper: Parameters<typeof planOf>[0]): string[] =>
    wrapper
      .get('main')
      .findAll('details .journal-row.selected')
      .map((row) => textOf(row.get('div')))

  it('表に出ている行の引き落としに色を付ける。期間を絞って行が表から消えると、予定は残り、色は消える', async () => {
    const { wrapper } = await mountCardPage()
    expect(planRowClasses(wrapper)).toEqual([true])

    await choosePeriod(wrapper, '5月')

    expect(planRows(wrapper)).toEqual(['4/30（火）3月の利用1件1,320済み'])
    expect(planRowClasses(wrapper)).toEqual([false])
  })

  it('選んでいる行の、利用の日の仕訳と引き落としの仕訳に色を付ける。選ぶ前は付けない', async () => {
    const { wrapper } = await mountCardPage()
    expect(selectedJournalDates(wrapper)).toEqual([])

    await clickRow(cardRowByText(wrapper, 'サーバー代'))

    expect(selectedJournalDates(wrapper)).toEqual(['3/5', '4/30'])
  })

  it('期間を月に絞っているときに、別の月の利用日を入れて離れると、表示がその月へ移る', async () => {
    const { wrapper, store } = await mountCardPage()
    await choosePeriod(wrapper, '3月')

    await focusNewCardRow(wrapper)
    await typeAndTab('11/20')
    await typeAndTab('消耗品費')
    await typeAndTab('架空の文具')
    await typeText('3980')
    await leaveCardTable(wrapper)
    await settle(store)

    expect(summaryOf(wrapper)).toMatchObject({ '11月の利用': '3,980' })
    expect(cardRows(wrapper).map((row) => cardRowByColumn(row)['摘要'])).toEqual(['架空の文具', ''])
  })

  it('自動で作る仕訳は、開いた状態で出て、見出しを押して開閉できる箱（details）にする', async () => {
    const { wrapper } = await mountCardPage()

    const journal = wrapper.get('main details')
    expect(journal.attributes('open')).toBeDefined()
    expect(textOf(journal.get('summary'))).toBe('自動で作る仕訳')
  })
})

describe('入力途中の赤い行の、前の行の値', () => {
  it('空の欄に前の行の値を見せ、空のまま tab で入る', async () => {
    const { wrapper } = await mountCardPage()
    await selectCardTab(wrapper, 'Bカード')
    const previous = cardRowByColumn(cardRowByText(wrapper, 'インク'))
    await clickRow(newCardRow(wrapper))
    await focusField(cardFieldIn(editingCardRow(wrapper), '利用日'))
    await typeText('')
    expect(cardFieldIn(editingCardRow(wrapper), '利用日').placeholder).toBe('7/15')

    await press('Tab')
    expect(activeFieldName()).toBe('勘定科目')
    await press('Tab')

    expect(cardFieldIn(editingCardRow(wrapper), '利用日').value).toBe('7/15')
    expect(cardFieldIn(editingCardRow(wrapper), '勘定科目').value).toBe(previous['勘定科目'])
  })

  it('一度確定した行が赤くなったときも、空の欄に前の行の値を見せ、空のまま tab で入る', async () => {
    const { wrapper } = await mountCardPage()
    await focusNewCardRow(wrapper)
    await typeAndTab('11/20')
    await typeAndTab('消耗品費')
    await typeAndTab('プリンター用紙')
    await typeText('3980')
    await leaveCardTable(wrapper)
    expect(cardRowByText(wrapper, 'プリンター用紙').classList.contains('draft')).toBe(false)

    await clickRow(cardRowByText(wrapper, 'プリンター用紙'))
    await focusField(cardFieldIn(editingCardRow(wrapper), '利用日'))
    await typeText('')
    await leaveCardTable(wrapper)
    expect(cardRowByText(wrapper, 'プリンター用紙').classList.contains('draft')).toBe(true)

    await clickRow(cardRowByText(wrapper, 'プリンター用紙'))
    await focusField(cardFieldIn(editingCardRow(wrapper), '利用日'))
    expect(cardFieldIn(editingCardRow(wrapper), '利用日').placeholder).toBe('3/5')
    await press('Tab')

    expect(cardFieldIn(editingCardRow(wrapper), '利用日').value).toBe('3/5')
  })

  it('確定した行の利用日を空にしても、前の行の値を見せず、tab でも入らない', async () => {
    const { wrapper } = await mountCardPage()
    await focusNewCardRow(wrapper)
    await typeAndTab('11/20')
    await typeAndTab('消耗品費')
    await typeAndTab('プリンター用紙')
    await typeText('3980')
    await leaveCardTable(wrapper)
    await clickRow(cardRowByText(wrapper, 'プリンター用紙'))
    await focusField(cardFieldIn(editingCardRow(wrapper), '利用日'))
    await typeText('')

    expect(cardFieldIn(editingCardRow(wrapper), '利用日').placeholder).toBe('')
    await press('Tab')
    expect(cardFieldIn(editingCardRow(wrapper), '利用日').value).toBe('')
  })
})

describe('キーの動き', () => {
  const rowOfActive = (wrapper: Parameters<typeof cardRows>[0]): number => cardRows(wrapper).findIndex((row) => row.contains(document.activeElement))

  it('↓ で、すぐ下の行の同じ欄へ移り、↑ で戻る。いちばん上の行の ↑ では動かない', async () => {
    const { wrapper } = await mountCardPage()
    await selectCardTab(wrapper, 'Bカード')
    await clickRow(cardRowByText(wrapper, 'インク'))
    await focusField(cardFieldIn(editingCardRow(wrapper), '摘要'))

    await press('ArrowDown')
    expect([rowOfActive(wrapper), activeFieldName()]).toEqual([1, '摘要'])

    await press('ArrowUp')
    expect([rowOfActive(wrapper), activeFieldName()]).toEqual([0, '摘要'])
    await press('ArrowUp')
    expect([rowOfActive(wrapper), activeFieldName()]).toEqual([0, '摘要'])
  })

  it('そろった行の利用日を直して return を押すと、保存して行が閉じる', async () => {
    const { wrapper, store } = await mountCardPage()
    await clickRow(cardRowByText(wrapper, 'サーバー代'))
    await focusField(cardFieldIn(editingCardRow(wrapper), '利用日'))
    await typeText('3/6')

    await press('Enter')
    await settle(store)

    expect(hasEditingCardRow(wrapper)).toBe(false)
    expect(cardRowByColumn(cardRowByText(wrapper, 'サーバー代')).利用日).toBe('3/6')
  })

  it('候補を return で選ぶだけでは行は閉じない。もう一度 return を押すと、保存して閉じる', async () => {
    const { wrapper, store } = await mountCardPage()
    await clickRow(cardRowByText(wrapper, 'サーバー代'))
    await focusField(cardFieldIn(editingCardRow(wrapper), '勘定科目'))
    await typeText('消耗品費')

    await press('Enter')
    expect(cardFieldIn(editingCardRow(wrapper), '勘定科目').value).toBe('消耗品費')

    await press('Enter')
    await settle(store)
    expect(hasEditingCardRow(wrapper)).toBe(false)
    expect(cardRowByColumn(cardRowByText(wrapper, 'サーバー代')).勘定科目).toBe('消耗品費')
  })

  it('欄が足りない行の return は、欄から出るだけ。続けて tab を押すと、次の欄に入る', async () => {
    const { wrapper } = await mountCardPage()
    await focusNewCardRow(wrapper)
    await typeText('12/1')

    await press('Enter')
    expect(document.activeElement).toBe(document.body)
    await press('Enter')
    expect(hasEditingCardRow(wrapper)).toBe(true)

    await press('Tab')
    expect(activeFieldName()).toBe('勘定科目')
  })

  it('金額の欄で return を押すと、行が確定し、下の行の利用日に入る', async () => {
    const { wrapper, store } = await mountCardPage()
    await clickRow(cardRowByText(wrapper, 'サーバー代'))
    await focusField(cardFieldIn(editingCardRow(wrapper), '金額'))
    await typeText('1500')

    await press('Enter')
    await settle(store)

    expect(cardRowByColumn(cardRowByText(wrapper, 'サーバー代')).金額).toBe('1,500')
    expect(activeFieldName()).toBe('利用日')
  })

  it('勘定科目の欄の候補は、esc で閉じ、欄は移らない', async () => {
    const { wrapper } = await mountCardPage()
    await focusNewCardRow(wrapper)
    await typeAndTab('11/20')
    await typeText('ts')
    expect(candidateTexts(wrapper)).not.toBeNull()

    await press('Escape')

    expect(candidateTexts(wrapper)).toBeNull()
    expect(activeFieldName()).toBe('勘定科目')
  })
})

describe('引き落とし日を手で修正する', () => {
  it('行の引き落とし日を押すと日付の欄になり、入れた日付が引き落とし日になる。予定と仕訳もその日になる', async () => {
    const { wrapper, store } = await mountCardPage()

    await clickRow(cardRowByText(wrapper, 'サーバー代'))
    await click(clickableByName(wrapper.get('main'), '引き落とし日を修正'))
    expect(activeFieldName()).toBe('引き落とし日')
    await typeText('5/10')
    await leaveCardTable(wrapper)
    await settle(store)

    expect(cardRowByColumn(cardRowByText(wrapper, 'サーバー代'))['引き落とし日']).toBe('5/10')
    expect(store.year.value?.cardUses.find((use) => use.text === 'サーバー代')).toMatchObject({ payDate: '2024-05-10', payDateEdited: true })
    expect(planRows(wrapper)).toEqual(['5/10（金）3月の利用1件1,320済み'])
  })

  it('利用日より前の日付は断り、理由を行の下に出す', async () => {
    const { wrapper, store } = await mountCardPage()

    await clickRow(cardRowByText(wrapper, 'サーバー代'))
    await click(clickableByName(wrapper.get('main'), '引き落とし日を修正'))
    await typeText('3/1')
    await focusField(cardFieldIn(editingCardRow(wrapper), '摘要'))

    expect(alertTexts(wrapper)).toEqual(['引き落とし日は、利用日以後の日付で入れてください'])
    expect(store.year.value?.cardUses.find((use) => use.text === 'サーバー代')).toMatchObject({ payDate: '2024-04-30', payDateEdited: false })
  })

  // 欄に入れた日は、欄を離れる前に行を離れても（↑・↓・tab）、そのまま保存する（要件定義.md 4章「行を離れると保存する」、order の31行）
  async function typePayDate(wrapper: Awaited<ReturnType<typeof mountCardPage>>['wrapper'], rowText: string, text: string | null): Promise<void> {
    await clickRow(cardRowByText(wrapper, rowText))
    await click(clickableByName(wrapper.get('main'), '引き落とし日を修正'))
    expect(activeFieldName()).toBe('引き落とし日')
    if (text !== null) await typeText(text)
  }

  it.each<[string, string]>([
    ['↓', 'ArrowDown'],
    ['tab', 'Tab'],
  ])('引き落とし日の欄に入れたまま %s で行を移っても、入れた日が引き落とし日になり、予定と仕訳もその日になる', async (_name, key) => {
    const { wrapper, store } = await mountCardPage()

    await typePayDate(wrapper, 'サーバー代', '5/10')
    await press(key)
    await settle(store)

    expect(store.year.value?.cardUses.find((use) => use.text === 'サーバー代')).toMatchObject({ payDate: '2024-05-10', payDateEdited: true })
    expect(planRows(wrapper)).toEqual(['5/10（金）3月の利用1件1,320済み'])
    expect(store.year.value?.vouchers.filter((voucher) => voucher.kind === 'cardPayment').map((voucher) => voucher.date)).toEqual(['2024-05-10'])
  })

  // サーバー代（3/5）の下に、同じ勘定科目の 3/20 の利用（ドメイン代 2,000円。4/30 に引き落とし済み）を足す
  async function addDomainUse(store: Awaited<ReturnType<typeof mountCardPage>>['store']): Promise<void> {
    const server = store.year.value?.cardUses.find((use) => use.text === 'サーバー代')
    if (server === undefined || server.draft) throw new Error('見本の帳簿に、サーバー代の利用がない')
    const saved = store.saveCardUse({ cardUseId: null, cardId: server.cardId, input: { dateInput: '3/20', accountId: server.accountId, subAccountId: server.subAccountId, text: 'ドメイン代', amountInput: '2000', payDateInput: null, businessPercentInput: null } })
    expect(saved).toMatchObject({ ok: true, cardUse: { payDate: '2024-04-30' } })
    await settle(store)
  }

  it('引き落とし日の欄に入れたまま ↑ で上の行へ移っても、入れた日が引き落とし日になり、引き落としの仕訳もその日の分に分かれる', async () => {
    const { wrapper, store } = await mountCardPage()
    await addDomainUse(store)

    await typePayDate(wrapper, 'ドメイン代', '5/10')
    await press('ArrowUp')
    await settle(store)

    expect(store.year.value?.cardUses.find((use) => use.text === 'ドメイン代')).toMatchObject({ payDate: '2024-05-10', payDateEdited: true })
    expect(store.year.value?.cardUses.find((use) => use.text === 'サーバー代')).toMatchObject({ payDate: '2024-04-30', payDateEdited: false })
    // 保存されなければ、引き落としの仕訳は 4/30 の 3,320円の1本のまま
    const payments = store.year.value?.vouchers.filter((voucher) => voucher.kind === 'cardPayment') ?? []
    expect(payments.map((voucher) => [voucher.date, voucher.lines[0].debit?.amount])).toEqual([
      ['2024-04-30', 1320],
      ['2024-05-10', 2000],
    ])
  })

  it('読めない日を入れたまま ↓ で下の行へ移ると、入力途中の行として残り、利用日の仕訳を作らない', async () => {
    const { wrapper, store } = await mountCardPage()
    await addDomainUse(store)
    const useId = store.year.value?.cardUses.find((use) => use.text === 'サーバー代')?.id

    await typePayDate(wrapper, 'サーバー代', '13/40')
    await press('ArrowDown')
    await settle(store)

    expect(store.year.value?.cardUses.find((use) => use.id === useId)).toMatchObject({ draft: true, payDate: null, payDateEdited: true })
    expect(store.year.value?.vouchers.some((voucher) => voucher.kind === 'cardUse' && voucher.origin.cardUseId === useId)).toBe(false)
  })

  it('欄を開いただけで ↓ で行を移っても、手で修正したことにしない', async () => {
    const { wrapper, store } = await mountCardPage()

    await typePayDate(wrapper, 'サーバー代', null)
    await press('ArrowDown')
    await settle(store)

    expect(store.year.value?.cardUses.find((use) => use.text === 'サーバー代')).toMatchObject({ payDate: '2024-04-30', payDateEdited: false })
  })

  it('帳簿にない口座のカードの行には、引き落とし日のボタンを出さない', async () => {
    const { wrapper } = await mountCardPage()
    await selectCardTab(wrapper, 'Bカード')

    await clickRow(cardRowByText(wrapper, 'インク'))

    expect(hasEditingCardRow(wrapper)).toBe(true)
    expect(hasClickable(wrapper.get('main'), '引き落とし日を修正')).toBe(false)
  })
})

describe('行を削除する・取り消す', () => {
  it('⌘⌫ で確認の窓を出し、「削除」で行と仕訳を消す。⌘Z で戻る', async () => {
    const { wrapper, store } = await mountCardPage()

    await clickRow(cardRowByText(wrapper, 'サーバー代'))
    await focusField(cardFieldIn(editingCardRow(wrapper), '摘要'))
    await press('Backspace', { metaKey: true })
    const dialog = requireDeleteDialog()
    expectDeleteDialogForm(dialog, LINE_TITLE)
    await clickInDialog(dialog, '削除')
    await settle(store)

    expect(cardRows(wrapper)).toHaveLength(1)
    expect(planOf(wrapper).text()).toContain('引き落としの予定はありません')
    expect(journalRows(wrapper)).toEqual([])

    await press('z', { metaKey: true })
    await settle(store)
    expect(cardRowByColumn(cardRowByText(wrapper, 'サーバー代'))['引き落とし日']).toBe('4/30')
    expect(planRows(wrapper)).toEqual(['4/30（火）3月の利用1件1,320済み'])
  })
})

describe('帳簿に入った行を空にする', () => {
  it('欄を全部空にして離れても、確認の窓は出ず、行は入力途中の行として残る。仕訳と予定からは消え、⌘Z で戻る', async () => {
    const { wrapper, store } = await mountCardPage()
    const useId = store.year.value?.cardUses.find((use) => use.text === 'サーバー代')?.id

    await clickRow(cardRowByText(wrapper, 'サーバー代'))
    for (const name of ['金額', '摘要', '補助科目', '勘定科目', '利用日'] as const) {
      await focusField(cardFieldIn(editingCardRow(wrapper), name))
      await typeText('')
    }
    await leaveCardTable(wrapper)
    await settle(store)

    expect(openNoticeDialog()).toBeNull()
    expect(store.year.value?.cardUses.find((use) => use.id === useId)).toMatchObject({ draft: true, date: null, accountId: null, amount: null })
    expect(cardRows(wrapper).filter((row) => row.classList.contains('draft'))).toHaveLength(1)
    expect(alertTexts(wrapper)).toEqual(['利用日・勘定科目・金額を入れてください'])
    expect(planOf(wrapper).text()).toContain('引き落としの予定はありません')
    expect(journalRows(wrapper)).toEqual([])

    await press('z', { metaKey: true })
    await settle(store)
    expect(cardRowByColumn(cardRowByText(wrapper, 'サーバー代'))).toMatchObject({ 番号: '4', 金額: '1,320', 引き落とし日: '4/30' })
  })
})

describe('確定した年度', () => {
  it('行は見るだけで、新しい行・番号のボタン・キーの案内を出さない', async () => {
    const { wrapper } = await mountCardPage({ editYear: closeSampleYear })

    expect(cardRows(wrapper)).toHaveLength(1)
    const row = cardRowByText(wrapper, 'サーバー代')
    expect(row.querySelector('button')).toBeNull()
    await clickRow(row)
    expect(hasEditingCardRow(wrapper)).toBe(false)
    expect(wrapper.find('main .keys').exists()).toBe(false)
    expect(newCardRow(wrapper)).toBe(row)
  })
})

describe('カードの画面からの行き来', () => {
  it('「＋」は新しいカードの設定、「カードの設定」は見ているカードの設定を開く。戻るボタンでカードの画面へ戻る', async () => {
    const { wrapper } = await mountCardPage()
    await selectCardTab(wrapper, 'Bカード')

    await click(clickableByName(wrapper.get('main'), 'カードの設定'))
    expect(wrapper.get('main h1').text()).toBe('カードの設定')
    expect(settingForm(wrapper).attributes('aria-label')).toBe('Bカードの設定')
    // 設定の画面でも、メニューの「カード」が今いる画面
    expect(wrapper.get('nav [aria-current="page"]').text()).toContain('カード')

    await click(clickableByName(wrapper.get('main'), 'カードの画面へ戻る'))
    expect(wrapper.get('main h1').text()).toBe('カード')
    expect(selectedTabName(wrapper)).toBe('⌘2Bカード')

    await click(clickableByName(wrapper.get('main'), 'カードを追加'))
    expect(settingForm(wrapper).attributes('aria-label')).toBe('新しいカードの設定')
  })

  it('⌘2 で2番目のカードのタブへ切り替える', async () => {
    const { wrapper } = await mountCardPage()

    await press('2', { metaKey: true })

    expect(selectedTabName(wrapper)).toBe('⌘2Bカード')
  })
})
