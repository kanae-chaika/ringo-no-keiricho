// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Allocation } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { ALLOCATION_YEAR, addSubAccount, payExpense, registerAllocation } from './allocation'
import { activeField, activeFieldName, candidateTexts, press, typeAndTab, typeText } from './cashbookInput'
import { storageWithOpenRequests } from './support'
import { openPage } from './transferPage'
import { accountByName, createFilledBook, createYearsStorage, mainOf, mountBook, openOfficeOf, openYearOf, settle, setupWorkStore } from './yearsPage'

enableAutoUnmount(afterEach)
afterEach(() => vi.restoreAllMocks())

// Issue 旧#56 按分一括の画面の、入力の行の操作（要件定義.md 5.5、docs/design/Anbun.dc.html、order の「人の回答」1〜4と「大事な決まり」の入力の欄の動き）。
// 画面のキーで、登録・「（補助科目なし）」・⌘⌫ での削除・重なる行の拒否・足りない欄の理由・矢印の移動・⌘Z・閉じるときの確定を確かめる。帳簿は架空のもの。

const PAGE_NAME = '按分一括'
const PERCENT = '事業用の割合'

type Prepared = { rent: string; supplies: string; communication: string; phone: string }

type SetupOptions = {
  // 用意の store で、画面を出す前に行う操作
  prepare?: (work: LedgerStore, prepared: Prepared) => void
}

// 架空の帳簿（地代家賃 840,000 円、通信費の補助科目「電話」に 40,000 円の支出がある）を作り、アプリで按分一括の画面を出す。
// ウインドウを閉じる要求・アプリの終了の要求を受ける口は、受けた handler を持っておく実装にする（tests/app/cashbook-input.test.ts と同じ）
async function setup(options: SetupOptions = {}) {
  const target = createYearsStorage()
  const work = await setupWorkStore(target.inner)
  const folder = await createFilledBook(work, { year: ALLOCATION_YEAR })
  const other = await createFilledBook(work, { year: ALLOCATION_YEAR, officeName: '架空の別の事業所' })
  await work.openLedger(folder)
  const year = openYearOf(work)
  const communication = accountByName(year, '通信費').id
  const prepared: Prepared = {
    rent: accountByName(year, '地代家賃').id,
    supplies: accountByName(year, '消耗品費').id,
    communication,
    phone: addSubAccount(work, communication, '電話', 'DENWA'),
  }
  payExpense(work, prepared.rent, 840000, '架空の家賃')
  payExpense(work, communication, 40000, '架空の電話代', { subAccountId: prepared.phone })
  options.prepare?.(work, prepared)
  await work.flushSaves()

  const closeHandlers: (() => Promise<boolean>)[] = []
  const terminateHandlers: (() => Promise<void>)[] = []
  const requests = storageWithOpenRequests(target.storage)
  const storage: LedgerStorage = {
    ...requests.storage,
    onCloseRequested(handler) {
      closeHandlers.push(handler)
      return () => closeHandlers.splice(closeHandlers.indexOf(handler), 1)
    },
    onTerminateRequested(handler) {
      terminateHandlers.push(handler)
      return () => terminateHandlers.splice(terminateHandlers.indexOf(handler), 1)
    },
  }
  const mounted = await mountBook(storage, folder, '2027-01-10T09:30:00+09:00')
  await openPage(mounted.wrapper, PAGE_NAME)
  await flushPromises()
  return { ...mounted, ...prepared, storage, folder, other, closeHandlers, terminateHandlers, requestOpen: requests.request }
}

// 按分一括の入力の行（登録した行を上から、いちばん下が新しい行）
function allocationRows(wrapper: VueWrapper): Element[] {
  return Array.from(mainOf(wrapper).element.querySelectorAll('.alloc-row'))
}

function newRow(wrapper: VueWrapper): Element {
  const row = allocationRows(wrapper).at(-1)
  if (row === undefined) throw new Error('新しい行が無い')
  return row
}

function inputIn(row: Element, name: '勘定科目' | '補助科目' | typeof PERCENT): HTMLInputElement {
  const input = row.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)
  if (input === null) throw new Error(`行に「${name}」の欄が無い`)
  return input
}

async function focusIn(row: Element, name: '勘定科目' | '補助科目' | typeof PERCENT): Promise<void> {
  const input = inputIn(row, name)
  input.focus()
  input.select()
  await flushPromises()
}

// 表の外（ヘッダーの「仕訳を検索」のボタン）へ移って、入力している行を離れる
async function leaveRows(wrapper: VueWrapper, store: LedgerStore): Promise<void> {
  wrapper.get<HTMLButtonElement>('header .search').element.focus()
  await settle(store)
}

function reasonOf(row: Element): { text: string; role: string | null } | null {
  const reason = row.querySelector('.reason')
  return reason === null ? null : { text: (reason.textContent ?? '').trim(), role: reason.getAttribute('role') }
}

function isRedRow(row: Element): boolean {
  return row.classList.contains('draft')
}

function allocationsOf(store: LedgerStore): Allocation[] {
  return openOfficeOf(store).allocations
}

describe('行の登録と削除（画面のキーで）', () => {
  it('新しい行で勘定科目を選び、割合を入れて行を離れると、1行登録される（補助科目のない勘定科目は、補助科目の欄を通りすぎる）', async () => {
    const { wrapper, store, rent } = await setup()
    await focusIn(newRow(wrapper), '勘定科目')

    await typeAndTab('地代')
    expect(activeFieldName()).toBe(PERCENT)
    await typeText('30')
    await leaveRows(wrapper, store)

    expect(allocationsOf(store).map((item) => [item.accountId, item.subAccountId, item.businessPercent])).toEqual([[rent, null, 30]])
    expect(allocationRows(wrapper)).toHaveLength(2)
  })

  it('補助科目の候補には、見出し・「1年の合計」・候補ごとの合計・「（補助科目なし）」の補足が出て、「（補助科目なし）」を選ぶと勘定科目でまとめた行になる', async () => {
    const { wrapper, store, communication } = await setup()
    await focusIn(newRow(wrapper), '勘定科目')

    await typeAndTab('通信')
    expect(activeFieldName()).toBe('補助科目')
    const popup = document.querySelector('.popup')
    expect((popup?.querySelector('.head')?.textContent ?? '').replace(/\s+/g, '')).toBe('通信費の補助科目1年の合計')
    expect(candidateTexts(wrapper)).toEqual(['DENWA電話40,000', '（補助科目なし）通信費をまとめて40,000'])

    await typeAndTab('なし')
    expect(activeFieldName()).toBe(PERCENT)
    await typeText('50')
    await leaveRows(wrapper, store)

    expect(allocationsOf(store).map((item) => [item.accountId, item.subAccountId, item.businessPercent])).toEqual([[communication, null, 50]])
  })

  it('新しい行で ⌘⌫ を押すと、打ちかけの値が全部消え、勘定科目の欄に戻る', async () => {
    const { wrapper, store } = await setup()
    await focusIn(newRow(wrapper), '勘定科目')
    await typeAndTab('地代')
    await typeText('80')

    await press('Backspace', { metaKey: true })
    await settle(store)

    expect(inputIn(newRow(wrapper), '勘定科目').value).toBe('')
    expect(inputIn(newRow(wrapper), PERCENT).value).toBe('')
    expect(document.activeElement).toBe(inputIn(newRow(wrapper), '勘定科目'))
    expect(allocationsOf(store)).toEqual([])
  })

  it('登録した行で ⌘⌫ を押すと、確認の窓を出さずに行が消える', async () => {
    const { wrapper, store } = await setup({ prepare: (work, { rent }) => void registerAllocation(work, rent, null, 30) })
    await focusIn(allocationRows(wrapper)[0], PERCENT)

    await press('Backspace', { metaKey: true })
    await settle(store)

    expect(allocationsOf(store)).toEqual([])
    expect(document.querySelector('[role="alertdialog"], [role="dialog"]')).toBeNull()
  })

  it('同じ勘定科目をもう一度登録しようとすると、赤い行のまま理由を出し、登録しない', async () => {
    const { wrapper, store } = await setup({ prepare: (work, { rent }) => void registerAllocation(work, rent, null, 30) })
    const before = allocationsOf(store)
    await focusIn(newRow(wrapper), '勘定科目')

    await typeAndTab('地代')
    await typeText('50')
    await leaveRows(wrapper, store)

    expect(allocationsOf(store)).toEqual(before)
    expect(isRedRow(newRow(wrapper))).toBe(true)
    expect(reasonOf(newRow(wrapper))).toEqual({ text: 'この勘定科目・補助科目は按分一括に登録しています', role: 'alert' })
  })
})

describe('登録できない行の理由（order の回答3、要件定義.md 5.5）', () => {
  it('補助科目のある勘定科目で、補助科目を選ばずに行を離れると、赤い行で「補助科目を選んでください」と出し、登録しない', async () => {
    const { wrapper, store } = await setup()
    await focusIn(newRow(wrapper), '勘定科目')

    await typeAndTab('通信')
    await press('Tab')
    expect(activeFieldName()).toBe(PERCENT)
    await typeText('50')
    await leaveRows(wrapper, store)

    expect(allocationsOf(store)).toEqual([])
    expect(isRedRow(newRow(wrapper))).toBe(true)
    expect(reasonOf(newRow(wrapper))).toEqual({ text: '補助科目を選んでください', role: 'alert' })
  })

  it('勘定科目が空のまま行を離れると、赤い行で「勘定科目を入れてください」と出し、登録しない', async () => {
    const { wrapper, store } = await setup()
    await focusIn(newRow(wrapper), '勘定科目')

    await press('Tab')
    expect(activeFieldName()).toBe(PERCENT)
    await typeText('50')
    await leaveRows(wrapper, store)

    expect(allocationsOf(store)).toEqual([])
    expect(isRedRow(newRow(wrapper))).toBe(true)
    expect(reasonOf(newRow(wrapper))).toEqual({ text: '勘定科目を入れてください', role: 'alert' })
  })

  // Issue 旧#73 の2。赤い理由の文は、共通の形（base.css の .error-text。13px・500）
  it('断る理由の文は、共通の赤い理由の文の形で出す', async () => {
    const { wrapper, store } = await setup()
    await focusIn(newRow(wrapper), '勘定科目')
    await press('Tab')
    await typeText('50')
    await leaveRows(wrapper, store)

    expect(newRow(wrapper).querySelector('[role="alert"]')?.classList.contains('error-text')).toBe(true)
  })

  it('登録した行の勘定科目を空にして離れても、前の値が残り、「勘定科目を入れてください」と出る', async () => {
    const { wrapper, store } = await setup({ prepare: (work, { communication, phone }) => void registerAllocation(work, communication, phone, 50) })
    const before = allocationsOf(store)
    await focusIn(allocationRows(wrapper)[0], '勘定科目')

    await typeText('')
    await focusIn(allocationRows(wrapper)[0], PERCENT)
    await leaveRows(wrapper, store)

    expect(allocationsOf(store)).toEqual(before)
    expect(reasonOf(allocationRows(wrapper)[0])?.text).toBe('勘定科目を入れてください')
  })

  it('登録した行の勘定科目と割合を空にして離れると、前の値が残り、「勘定科目を入れてください。割合を入れてください。」と出る', async () => {
    const { wrapper, store } = await setup({ prepare: (work, { communication, phone }) => void registerAllocation(work, communication, phone, 50) })
    const before = allocationsOf(store)
    await focusIn(allocationRows(wrapper)[0], '勘定科目')

    await typeText('')
    await focusIn(allocationRows(wrapper)[0], PERCENT)
    await typeText('')
    await leaveRows(wrapper, store)

    expect(allocationsOf(store)).toEqual(before)
    expect(reasonOf(allocationRows(wrapper)[0])?.text).toBe('勘定科目を入れてください。割合を入れてください。')
  })

  it('勘定科目が空で、割合が範囲の外のときは、勘定科目の理由に続けて割合の理由も出る', async () => {
    const { wrapper, store } = await setup()
    await focusIn(newRow(wrapper), '勘定科目')

    await press('Tab')
    await typeText('150')
    await leaveRows(wrapper, store)

    expect(allocationsOf(store)).toEqual([])
    expect(isRedRow(newRow(wrapper))).toBe(true)
    expect(reasonOf(newRow(wrapper))?.text).toBe('勘定科目を入れてください。割合は0から100の数字で入れてください。')
  })

  it('補助科目を選ばず、割合も空のまま離れると、「補助科目を選んでください。割合を入れてください。」と出る', async () => {
    const { wrapper, store } = await setup()
    await focusIn(newRow(wrapper), '勘定科目')

    await typeAndTab('通信')
    await press('Tab')
    await leaveRows(wrapper, store)

    expect(allocationsOf(store)).toEqual([])
    expect(reasonOf(newRow(wrapper))?.text).toBe('補助科目を選んでください。割合を入れてください。')
  })

  it('登録した行を、補助科目を選んでいない形に変えて離れても、前の値が残る', async () => {
    const { wrapper, store } = await setup({ prepare: (work, { communication, phone }) => void registerAllocation(work, communication, phone, 50) })
    const before = allocationsOf(store)
    await focusIn(allocationRows(wrapper)[0], '補助科目')

    await typeText('')
    await focusIn(allocationRows(wrapper)[0], PERCENT)
    await leaveRows(wrapper, store)

    expect(allocationsOf(store)).toEqual(before)
    expect(reasonOf(allocationRows(wrapper)[0])?.text).toBe('補助科目を選んでください')
  })

  it('個別に按分している経費を選んだときの理由は、行を赤くせず、普通の文字で出す', async () => {
    const { wrapper, store } = await setup({ prepare: (work, { supplies }) => void payExpense(work, supplies, 10000, '架空の文具', { businessPercentInput: '85' }) })
    await focusIn(newRow(wrapper), '勘定科目')

    await typeAndTab('消耗')
    await typeText('50')
    await leaveRows(wrapper, store)

    expect(allocationsOf(store)).toEqual([])
    expect(isRedRow(newRow(wrapper))).toBe(false)
    expect(reasonOf(newRow(wrapper))).toEqual({ text: 'この勘定科目・補助科目は個別に按分しているため、一括では按分できません', role: 'status' })
    expect(inputIn(newRow(wrapper), PERCENT).classList.contains('has-error')).toBe(false)
    // 普通の文字の案内は、赤い理由の文の形にしない
    expect(newRow(wrapper).querySelector('[role="status"]')?.classList.contains('error-text')).toBe(false)
  })
})

describe('エラーの欄を直すとき（要件定義.md 4章。出納帳・カード・振替伝票と同じ）', () => {
  const errorFieldsOf = (row: Element): (string | null)[] => Array.from(row.querySelectorAll('input.has-error')).map((input) => input.getAttribute('aria-label'))

  it('エラーのある欄だけを赤い枠にし、打ち始めるとその欄の理由だけを消す。全部消えたら背景も戻し、直さずに離れるとまた出す', async () => {
    const { wrapper, store } = await setup()
    await focusIn(newRow(wrapper), '勘定科目')
    await press('Tab')
    await typeText('150')
    await leaveRows(wrapper, store)
    const both = '勘定科目を入れてください。割合は0から100の数字で入れてください。'
    expect(errorFieldsOf(newRow(wrapper))).toEqual(['勘定科目', PERCENT])

    // 欄に入っただけでは消さない
    await focusIn(newRow(wrapper), PERCENT)
    expect(reasonOf(newRow(wrapper))?.text).toBe(both)
    await typeText('200')
    expect(reasonOf(newRow(wrapper))?.text).toBe('勘定科目を入れてください')
    expect(isRedRow(newRow(wrapper))).toBe(true)
    expect(errorFieldsOf(newRow(wrapper))).toEqual(['勘定科目'])

    await focusIn(newRow(wrapper), '勘定科目')
    expect(reasonOf(newRow(wrapper))?.text).toBe(both)
    await focusIn(newRow(wrapper), PERCENT)
    await typeText('50')
    await focusIn(newRow(wrapper), '勘定科目')
    await typeText('ほげ')
    expect(reasonOf(newRow(wrapper))).toBeNull()
    expect(isRedRow(newRow(wrapper))).toBe(false)

    await focusIn(newRow(wrapper), PERCENT)
    expect(reasonOf(newRow(wrapper))?.text).toBe('勘定科目を入れてください')
    expect(isRedRow(newRow(wrapper))).toBe(true)
  })

  it('割合の欄で間違いのまま return を押すと、欄を離れなくても理由を出す', async () => {
    const { wrapper } = await setup()
    await focusIn(newRow(wrapper), '勘定科目')
    await typeAndTab('地代')
    await typeText('150')
    await press('Enter')
    expect(reasonOf(newRow(wrapper))?.text).toBe('割合は0から100の数字で入れてください')
  })

  it('登録済みの理由は、割合を打っても残り、勘定科目を打ち始めると消え、同じ勘定科目に戻して離れるとまた出る', async () => {
    const { wrapper, store } = await setup({ prepare: (work, { rent }) => void registerAllocation(work, rent, null, 30) })
    const duplicate = 'この勘定科目・補助科目は按分一括に登録しています'
    await focusIn(newRow(wrapper), '勘定科目')
    await typeAndTab('地代')
    await typeText('50')
    await leaveRows(wrapper, store)
    expect(errorFieldsOf(newRow(wrapper))).toEqual(['勘定科目'])

    await focusIn(newRow(wrapper), PERCENT)
    await typeText('60')
    expect(reasonOf(newRow(wrapper))?.text).toBe(duplicate)

    await focusIn(newRow(wrapper), '勘定科目')
    await typeText('地')
    expect(reasonOf(newRow(wrapper))).toBeNull()
    expect(isRedRow(newRow(wrapper))).toBe(false)
    await typeAndTab('地代')
    expect(reasonOf(newRow(wrapper))?.text).toBe(duplicate)

    await focusIn(newRow(wrapper), '勘定科目')
    await typeAndTab('消耗')
    expect(reasonOf(newRow(wrapper))).toBeNull()
  })
})

describe('矢印のキー（出納帳と同じ）', () => {
  async function setupTwoRows() {
    return setup({
      prepare: (work, { rent, supplies }) => {
        registerAllocation(work, rent, null, 30)
        registerAllocation(work, supplies, null, 40)
      },
    })
  }

  it('↓・↑ で、下・上の行の同じ欄に入る', async () => {
    const { wrapper } = await setupTwoRows()
    const [first, second] = allocationRows(wrapper)
    await focusIn(first, PERCENT)

    await press('ArrowDown')
    expect(activeField()).toBe(inputIn(second, PERCENT))
    await press('ArrowUp')
    expect(activeField()).toBe(inputIn(first, PERCENT))
  })

  it('文字を全部選んだ欄で、→ で次の欄へ、← で前の欄へ移る（補助科目のない勘定科目では、補助科目の欄を通りすぎる）', async () => {
    const { wrapper } = await setupTwoRows()
    const [first] = allocationRows(wrapper)
    await focusIn(first, '勘定科目')

    await press('ArrowRight')
    expect(activeField()).toBe(inputIn(first, PERCENT))
    await focusIn(first, PERCENT)
    await press('ArrowLeft')
    expect(activeField()).toBe(inputIn(first, '勘定科目'))
  })

  it('補助科目の候補の一覧を開いている間の ↓ は、候補を選び、行を移らない', async () => {
    const { wrapper } = await setupTwoRows()
    await focusIn(newRow(wrapper), '勘定科目')
    await typeAndTab('通信')

    await press('ArrowDown')

    expect(activeFieldName()).toBe('補助科目')
    expect(activeField().closest('.alloc-row')).toBe(newRow(wrapper))
  })
})

describe('⌘Z と、閉じるときの確定（出納帳・摘要の画面と同じ）', () => {
  it('まだ帳簿に送っていない割合があるときの ⌘Z は、入力を捨てるだけで、取り消さない。入力が無ければ取り消す', async () => {
    const { wrapper, store, rent } = await setup()
    // 取り消せるよう、画面を出した store で登録する
    registerAllocation(store, rent, null, 30)
    await settle(store)
    await focusIn(allocationRows(wrapper)[0], PERCENT)
    await typeText('45')

    await press('z', { metaKey: true })
    await settle(store)

    expect(inputIn(allocationRows(wrapper)[0], PERCENT).value).toBe('30')
    expect(allocationsOf(store).map((item) => [item.accountId, item.businessPercent])).toEqual([[rent, 30]])

    // 入力が無くなったので、次の ⌘Z は、帳簿の変更（割合の登録）を取り消す
    await press('z', { metaKey: true })
    await settle(store)
    expect(allocationsOf(store)).toEqual([])
  })

  it('まだ帳簿に送っていない割合があるときの ⇧⌘Z は、やり直せる履歴があっても、何もしない', async () => {
    const { wrapper, store, rent, supplies } = await setup()
    // 取り消した変更（やり直せる履歴）を作る。画面を出した store で2件登録し、2件目を ⌘Z で取り消す
    registerAllocation(store, rent, null, 30)
    await settle(store)
    registerAllocation(store, supplies, null, 40)
    await settle(store)
    await press('z', { metaKey: true })
    await settle(store)
    expect(allocationsOf(store).map((item) => [item.accountId, item.businessPercent])).toEqual([[rent, 30]])
    await focusIn(allocationRows(wrapper)[0], PERCENT)
    await typeText('45')

    await press('z', { metaKey: true, shiftKey: true })
    await settle(store)

    expect(inputIn(allocationRows(wrapper)[0], PERCENT).value).toBe('45')
    expect(allocationsOf(store).map((item) => [item.accountId, item.businessPercent])).toEqual([[rent, 30]])
  })

  it('ウインドウを閉じる要求を受けると、打ちかけの割合が帳簿に入ってから閉じてよくなる', async () => {
    const { wrapper, store, closeHandlers } = await setup({ prepare: (work, { rent }) => void registerAllocation(work, rent, null, 30) })
    await focusIn(allocationRows(wrapper)[0], PERCENT)
    await typeText('45')

    expect(closeHandlers).toHaveLength(1)
    expect(await closeHandlers[0]()).toBe(true)

    expect(allocationsOf(store).map((item) => item.businessPercent)).toEqual([45])
  })

  it('アプリの終了の要求を受けると、打ちかけの割合が帳簿に入る', async () => {
    const { wrapper, store, terminateHandlers } = await setup({ prepare: (work, { rent }) => void registerAllocation(work, rent, null, 30) })
    await focusIn(allocationRows(wrapper)[0], PERCENT)
    await typeText('45')

    expect(terminateHandlers).toHaveLength(1)
    await terminateHandlers[0]()

    expect(allocationsOf(store).map((item) => item.businessPercent)).toEqual([45])
  })

  it('別の帳簿へ切り替えるときは、打ちかけの割合を、入力した帳簿へ確定してから切り替える', async () => {
    const { wrapper, store, folder, other, requestOpen, storage } = await setup({ prepare: (work, { rent }) => void registerAllocation(work, rent, null, 30) })
    await focusIn(allocationRows(wrapper)[0], PERCENT)
    await typeText('45')

    requestOpen(other)
    await vi.waitFor(() => expect(store.office.value?.name).toBe('架空の別の事業所'))
    await settle(store)

    const office = JSON.parse(await storage.readText(folder, 'office.json')) as { allocations: Allocation[] }
    expect(office.allocations.map((item) => item.businessPercent)).toEqual([45])
  })

  it('前の帳簿だけにある科目の登録行があっても、切替時に新しい行の入力を捨てる', async () => {
    const { wrapper, store, other, session, storage } = await setup({
      prepare(work) {
        expect(work.changeAccounts({ type: 'addAccount', category: 'sga', name: '撮影費', kana: 'SATSUEI', opening: 0, formLine: 'blank' })).toEqual({ ok: true })
        registerAllocation(work, accountByName(openYearOf(work), '撮影費').id, null, 30)
      },
    })
    await focusIn(newRow(wrapper), '勘定科目')
    await typeAndTab('地代')
    expect(inputIn(newRow(wrapper), '勘定科目').value).toBe('地代家賃')

    expect(await store.openLedger(other)).toMatchObject({ ok: true })
    await settle(store)

    expect(allocationRows(wrapper)).toHaveLength(1)
    expect(inputIn(newRow(wrapper), '勘定科目').value).toBe('')
    expect(reasonOf(newRow(wrapper))).toBeNull()
    session.navigate('cashbook')
    await settle(store)
    expect(allocationsOf(store)).toEqual([])
    expect(JSON.parse(await storage.readText(other, 'office.json')).allocations).toEqual([])
  })

  // Chrome は、フォーカスのある要素を外すときに focusout を出す（happy-dom は出さない）。同じ順で出す
  function fireFocusoutOnRemoval(): void {
    const removeChild = Node.prototype.removeChild
    vi.spyOn(Node.prototype, 'removeChild').mockImplementation(function <T extends Node>(this: Node, child: T): T {
      const focused = document.activeElement
      if (focused instanceof HTMLElement && focused !== document.body && child.contains(focused)) focused.blur()
      return removeChild.call(this, child) as T
    })
  }

  it('割合の欄から ⌘⌫ で行を消したとき、消えた行をもう一度保存しようとしない', async () => {
    const { wrapper, store } = await setup({ prepare: (work, { rent }) => void registerAllocation(work, rent, null, 50) })
    const changes = vi.spyOn(store, 'changeAllocations')
    fireFocusoutOnRemoval()
    await focusIn(allocationRows(wrapper)[0], PERCENT)

    await press('Backspace', { metaKey: true })
    await settle(store)

    expect(allocationsOf(store)).toEqual([])
    expect(changes.mock.calls.map(([operation]) => operation.type)).toEqual(['delete'])
  })

  it('登録を断られた新しい行にフォーカスを置いたまま別の帳簿へ切り替えても、切り替えた先に登録しない', async () => {
    const { wrapper, store, other, storage } = await setup({ prepare: (work, { rent }) => void registerAllocation(work, rent, null, 50) })
    fireFocusoutOnRemoval()
    await focusIn(newRow(wrapper), '勘定科目')
    await typeAndTab('地代')
    await typeText('30')
    expect(activeFieldName()).toBe(PERCENT)

    expect(await store.openLedger(other)).toMatchObject({ ok: true })
    await settle(store)

    expect(allocationsOf(store)).toEqual([])
    expect(JSON.parse(await storage.readText(other, 'office.json')).allocations).toEqual([])
  })

  it('別の帳簿へ切り替えると、足りない欄のある新しい行を、次の帳簿の画面に残さない', async () => {
    const { wrapper, store, other, requestOpen } = await setup()
    await focusIn(newRow(wrapper), '勘定科目')
    await typeAndTab('地代')

    requestOpen(other)
    await vi.waitFor(() => expect(store.office.value?.name).toBe('架空の別の事業所'))
    await settle(store)
    // 帳簿を開くと出納帳が出るので、メニューから按分一括を開く
    await openPage(wrapper, PAGE_NAME)
    await settle(store)

    expect(inputIn(newRow(wrapper), '勘定科目').value).toBe('')
    expect(reasonOf(newRow(wrapper))).toBeNull()
  })

  it('打ちかけのまま ⌘[ で画面を移ると、割合が帳簿に入る', async () => {
    const { wrapper, store } = await setup({ prepare: (work, { rent }) => void registerAllocation(work, rent, null, 50) })
    await focusIn(allocationRows(wrapper)[0], PERCENT)
    await typeText('40')

    await press('[', { metaKey: true })
    await settle(store)

    expect(allocationRows(wrapper)).toHaveLength(0)
    expect(allocationsOf(store).map((item) => item.businessPercent)).toEqual([40])
  })

  it('別のアプリへ切り替えただけでは（欄が activeElement のまま focusout が届く）、打ちかけの割合を帳簿に入れない', async () => {
    const { wrapper, store } = await setup()
    await focusIn(newRow(wrapper), '勘定科目')
    await typeAndTab('地代')
    await typeText('8')

    inputIn(newRow(wrapper), PERCENT).dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
    await settle(store)

    expect(allocationsOf(store)).toEqual([])
    expect(reasonOf(newRow(wrapper))).toBeNull()
  })
})
