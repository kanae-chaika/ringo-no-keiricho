// @vitest-environment happy-dom
import { enableAutoUnmount } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import type { Voucher, YearFile } from '@core/model'
import { withLastVoucherNo } from '../fixtures/lastVoucherNo'
import { ACCOUNT, createSampleYear } from '../fixtures/sampleBook'
import { click, clickableByName, compact, hasClickable, mountApp, textOf } from './mountApp'
import { setupSampleLedger } from './transferLedger'
import { choosePeriod, filledLines, openPage } from './transferPage'

enableAutoUnmount(afterEach)

// 帳票の画面に共通の、入力途中の行の知らせ（要件定義.md 5.6、order「人が決めたこと」、docs/design/InputStates.dc.html の8）。
// 今これを出す帳票は仕訳日記帳だけなので、仕訳日記帳の画面で確かめる。
// 「行を見る」で開く伝票の選び方は core（tests/ledger-period.test.ts の firstDraftVoucher）で確かめる。
//
// 見本の帳簿（2024年）の入力途中の行は2件: 振替伝票の 6/1 no3「入力途中の見本」と、カードの画面の 8/2 の行（u_5k9m3x7c1v4n。伝票はまだ無い）。
// 並び順は、伝票（日付順）のあとにカードの行。

const NOW = (): Date => new Date('2024-12-12T09:30:00+09:00')
const PAGE_NAME = '仕訳日記帳'
const VIEW = '行を見る'
const noticeText = (count: number): string => `入力途中の行が${count}件あります（帳票に入っていません）`

// 見本の入力途中の伝票（no3）を写して、id・番号・日付・摘要だけを変えたもの
function draftLike(id: string, no: number, date: string, text: string): Voucher {
  const sample = createSampleYear().vouchers.find((voucher) => voucher.draft)
  if (sample === undefined) throw new Error('見本の帳簿に入力途中の伝票がない')
  return {
    ...structuredClone(sample),
    id,
    no,
    date,
    lines: [
      {
        debit: { accountId: ACCOUNT.supplies, accountName: '消耗品費', subAccountId: null, subAccountName: null, amount: 1100 },
        credit: { accountId: ACCOUNT.cash, accountName: '現金', subAccountId: null, subAccountName: null, amount: 1100 },
        text,
      },
    ],
  }
}

// 見本の no3（6/1）より番号が大きく、配列でも後ろにあるが、日付が早い入力途中の伝票（2/15）と、遅い伝票（9/1）を足す
const EARLY_TEXT = '架空の早い入力途中'
function withMoreDrafts(year: YearFile): YearFile {
  return withLastVoucherNo({
    ...year,
    vouchers: [...year.vouchers, draftLike('v_aaaaaaaaaaa9', 9, '2024-09-01', '架空の遅い入力途中'), draftLike('v_aaaaaaaaaab1', 10, '2024-02-15', EARLY_TEXT)],
  })
}

const withoutCardDrafts = (year: YearFile): YearFile => ({ ...year, cardUses: year.cardUses.filter((cardUse) => !cardUse.draft) })
const withoutVoucherDrafts = (year: YearFile): YearFile => ({ ...year, vouchers: year.vouchers.filter((voucher) => !voucher.draft) })
const withoutDrafts = (year: YearFile): YearFile => withoutCardDrafts(withoutVoucherDrafts(year))

async function mountJournal(editYear?: (year: YearFile) => YearFile) {
  const { storage } = await setupSampleLedger({ editYear })
  const mounted = await mountApp(storage, NOW)
  await openPage(mounted.wrapper, PAGE_NAME)
  return mounted
}

let scrollIntoView: MockInstance<Element['scrollIntoView']>

beforeEach(() => {
  scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
})
afterEach(() => {
  scrollIntoView.mockRestore()
})

// 知らせ（role="status" で、「入力途中の行が」で始まるもの）
function notices(wrapper: VueWrapper): DOMWrapper<Element>[] {
  return wrapper
    .get('main')
    .findAll('[role="status"]')
    .filter((item) => textOf(item).startsWith(compact('入力途中の行が')))
}

function notice(wrapper: VueWrapper): DOMWrapper<Element> {
  const found = notices(wrapper)
  if (found.length !== 1) throw new Error(`入力途中の行の知らせが${found.length}個ある（1個のはず）`)
  return found[0]
}

describe('入力途中の行の知らせ', () => {
  it('入力途中の伝票とカードの行の数と「行を見る」を出す', async () => {
    const { wrapper } = await mountJournal()

    expect(textOf(notice(wrapper))).toBe(compact(noticeText(2) + VIEW))
    expect(hasClickable(notice(wrapper), VIEW)).toBe(true)
  })

  it('件数は伝票とカードの行の数で、期間で絞っても、年度の全部の入力途中の行を数える', async () => {
    const { wrapper } = await mountJournal(withMoreDrafts)
    expect(textOf(notice(wrapper))).toContain(compact(noticeText(4)))

    // 1月には、入力途中の行が無い
    await choosePeriod(wrapper, '1月')
    expect(textOf(notice(wrapper))).toContain(compact(noticeText(4)))
  })

  it('入力途中の行がカードの行だけのときは、「行を見る」でカードの画面のその行を、赤い行のまま開く', async () => {
    const { wrapper } = await mountJournal(withoutVoucherDrafts)
    expect(textOf(notice(wrapper))).toContain(compact(noticeText(1)))

    await click(clickableByName(notice(wrapper), VIEW))

    expect(textOf(wrapper.get('main').get('h1'))).toBe('カード')
    const row = wrapper.get('main').get('[data-card-use-id="u_5k9m3x7c1v4n"]')
    expect(row.classes()).toContain('draft')
    expect(textOf(row.get('[role="alert"]'))).toBe(compact('勘定科目・金額を入れてください'))
    expect((row.get('input[aria-label="利用日"]').element as HTMLInputElement).value).toBe('8/2')
  })

  it('「行を見る」は、日付順で最初の入力途中の伝票を、入力した画面で開く', async () => {
    const { wrapper } = await mountJournal(withMoreDrafts)

    await click(clickableByName(notice(wrapper), VIEW))

    expect(textOf(wrapper.get('main').get('h1'))).toBe('振替伝票')
    expect(filledLines(wrapper)[0]).toEqual(['消耗品費', '', '1100', '現金', '', '1100', EARLY_TEXT])
  })

  it('入力途中の伝票が無ければ、知らせを出さない', async () => {
    const { wrapper } = await mountJournal(withoutDrafts)

    expect(notices(wrapper)).toEqual([])
    expect(hasClickable(wrapper.get('main'), VIEW)).toBe(false)
  })
})

describe('「行を見る」で開いた画面の、残りの件数と「次へ」', () => {
  const NEXT = '次へ'
  const remaining = (wrapper: VueWrapper): string[] =>
    wrapper
      .get('main')
      .findAll('[role="status"]')
      .map((item) => textOf(item))
      .filter((text) => text.includes('残り'))

  it('「次へ」で、日付順に次の入力途中の伝票を開き、最後の次は最初に回る', async () => {
    const { wrapper } = await mountJournal(withMoreDrafts)
    await click(clickableByName(notice(wrapper), VIEW))
    expect(remaining(wrapper)).toEqual([compact(`入力途中の行 残り4件${NEXT}`)])

    // 伝票（日付順）のあとに、カードの行（カードの画面で開く）
    const texts: string[] = []
    for (let i = 0; i < 4; i += 1) {
      await click(clickableByName(wrapper.get('main'), NEXT))
      const title = textOf(wrapper.get('main').get('h1'))
      texts.push(title === 'カード' ? title : filledLines(wrapper)[0][6])
    }
    expect(texts).toEqual(['入力途中の見本', '架空の遅い入力途中', 'カード', EARLY_TEXT])
  })

  it('ほかに残っていなければ「次へ」は押せない。全部無くなると、知らせも消える', async () => {
    const { wrapper, store } = await mountJournal(withoutCardDrafts)
    await click(clickableByName(notice(wrapper), VIEW))
    expect(clickableByName(wrapper.get('main'), NEXT).attributes('disabled')).toBeDefined()

    const draft = store.year.value!.vouchers.find((voucher) => voucher.draft)!
    store.deleteTransferVoucher(draft.id)
    await wrapper.vm.$nextTick()

    expect(remaining(wrapper)).toEqual([])
  })

  it('ほかの移動をすると、出さない', async () => {
    const { wrapper } = await mountJournal(withMoreDrafts)
    await click(clickableByName(notice(wrapper), VIEW))

    await openPage(wrapper, PAGE_NAME)
    await openPage(wrapper, '振替伝票')

    expect(remaining(wrapper)).toEqual([])
  })
})
