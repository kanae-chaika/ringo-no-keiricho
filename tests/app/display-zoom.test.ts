// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import type { ZoomAction } from '@core/input'
import type { LedgerStorage } from '../../src/storage/types'
import { parseSettings } from '../../src/stores/appSettings'
import { click, clickableByName, compact, mountApp, storageWithLedgers, textOf } from './mountApp'
import { TEST_YEAR, createTestStorage, newCashIncomeVoucher, setupStore, yearFolderOf } from './support'
import { createExitRequests } from './transferPage'
import { activeFieldName, candidateTexts, fieldIn, focusField, focusNewRow, isDraftRow, newRow, typeAndTab, typeText } from './cashbookInput'

enableAutoUnmount(afterEach)

// 表示の大きさ（Issue 旧#20、要件定義.md 3章「表示の大きさ」、docs/design/Main.dc.html のヘッダー、InputStates.dc.html の 15）。
// 拡大は webview の倍率（保存先の setZoom）だけで行う。保存先の setZoom に渡した倍率は、ブラウザ用の保存先の setZoomFactor で受け取る。
const NOW = () => new Date('2026-12-12T09:30:00+09:00')
const OFFICE = '架空の事業所'
const FOLDER = yearFolderOf(OFFICE, TEST_YEAR)
// 100%のときの倍率（CSS は13px基準のまま、ふつうの文字を14pxにする）
const BASE_FACTOR = 14 / 13

const TOGGLE_NAME = '表示の大きさ'

beforeEach(() => {
  document.documentElement.removeAttribute('style')
  document.body.removeAttribute('style')
})

// 保存先の setZoom に渡した倍率を、渡した順にためる
function zoomRecorder() {
  const factors: number[] = []
  return {
    factors,
    setZoomFactor: async (factor: number) => {
      factors.push(factor)
    },
    last(): number {
      const value = factors.at(-1)
      if (value === undefined) throw new Error('setZoom が呼ばれていない')
      return value
    },
  }
}

const WINDOW_WIDTH = window.innerWidth

// webview の倍率が画面に届いたときの、画面の幅の変化（倍率に反比例する）
async function arriveZoom(percent: number): Promise<void> {
  window.innerWidth = Math.round((WINDOW_WIDTH * 100) / percent)
  window.dispatchEvent(new Event('resize'))
  await flushPromises()
}

// 帳簿を1つ作った保存先（setZoom の倍率をためる）
async function storageWithBook(recorder: ReturnType<typeof zoomRecorder>): Promise<LedgerStorage> {
  const inner = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: TEST_YEAR }])
  return { ...inner, setZoom: (factor: number) => recorder.setZoomFactor(factor) }
}

async function mountBook(storage: LedgerStorage) {
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  return mounted
}

function toggle(wrapper: VueWrapper): DOMWrapper<Element> {
  return clickableByName(wrapper.get('header'), TOGGLE_NAME)
}

// 開いたところ（role="group"、名前は「表示の大きさ」）。開いていなければ null
function panel(wrapper: VueWrapper): DOMWrapper<Element> | null {
  const found = wrapper.findAll(`[role="group"][aria-label="${TOGGLE_NAME}"]`)
  if (found.length > 1) throw new Error(`開いたところが${found.length}個ある`)
  return found[0] ?? null
}

function openPanel(wrapper: VueWrapper): DOMWrapper<Element> {
  const opened = panel(wrapper)
  if (opened === null) throw new Error('表示の大きさを開いていない')
  return opened
}

// 開いたところの「100%に戻す」の段のボタン（キーの「⌘0」も同じボタンの中にある）
function resetButton(target: DOMWrapper<Element>): DOMWrapper<Element> {
  const found = target.findAll('button').filter((item) => compact(item.attributes('aria-label') ?? item.text()).startsWith('100%に戻す'))
  if (found.length !== 1) throw new Error(`「100%に戻す」のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

function isDisabled(target: DOMWrapper<Element>): boolean {
  return target.attributes('disabled') !== undefined
}

type Modifiers = { metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean; isComposing?: boolean }

async function press(key: string, modifiers: Modifiers): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...modifiers })
  document.body.dispatchEvent(event)
  await flushPromises()
  return event
}

describe('100%の大きさ', () => {
  it('設定が無い初めての起動でも、はじめの画面を出す前に 14÷13 の倍率で setZoom を呼ぶ', async () => {
    const recorder = zoomRecorder()
    const storage = createTestStorage({ setZoomFactor: recorder.setZoomFactor })

    const { wrapper } = await mountApp(storage, NOW)

    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
    expect(recorder.factors).toEqual([BASE_FACTOR])
  })

  it('ヘッダーの右端に「表示の大きさ」のボタンがあり、今の大きさ「100%」を出す', async () => {
    const recorder = zoomRecorder()
    const { wrapper } = await mountBook(await storageWithBook(recorder))

    const button = toggle(wrapper)

    expect(button.attributes('title')).toBe(TOGGLE_NAME)
    expect(textOf(button)).toContain('100%')
    // 右端（ヘッダーの押せる要素の最後）
    expect(wrapper.get('header').findAll('button, a').at(-1)?.element).toBe(button.element)
  })

  it('setZoom が失敗しても、起動は止めずに理由を出す', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const storage = createTestStorage({
      setZoomFactor: async () => {
        throw new Error('倍率を変えられない')
      },
    })

    const { wrapper, session } = await mountApp(storage, NOW)

    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
    expect(session.launchError.value).toBeNull()
    expect(error).toHaveBeenCalled()
  })
})

describe('ヘッダーのボタン', () => {
  it('押すと「－」「＋」「100%に戻す」が開き、今の大きさを出す。もう一度押すと閉じる', async () => {
    const { wrapper } = await mountBook(await storageWithBook(zoomRecorder()))
    expect(panel(wrapper)).toBeNull()

    await click(toggle(wrapper))

    const opened = openPanel(wrapper)
    expect(textOf(opened)).toContain('100%')
    expect(clickableByName(opened, '縮小').exists()).toBe(true)
    expect(clickableByName(opened, '拡大').exists()).toBe(true)
    expect(resetButton(opened).exists()).toBe(true)

    await click(toggle(wrapper))

    expect(panel(wrapper)).toBeNull()
  })

  it('開いたところの中を押しても閉じず、外側を押すと閉じる', async () => {
    const { wrapper } = await mountBook(await storageWithBook(zoomRecorder()))
    await click(toggle(wrapper))

    await clickableByName(openPanel(wrapper), '拡大').trigger('pointerdown')
    expect(panel(wrapper)).not.toBeNull()

    await wrapper.get('main').trigger('pointerdown')
    expect(panel(wrapper)).toBeNull()

    // 閉じたあとも、もう一度開ける
    await click(toggle(wrapper))
    expect(panel(wrapper)).not.toBeNull()
  })

  it('出納帳の入力の途中で押しても、行を離れず、カーソルと候補が残る', async () => {
    const { wrapper } = await mountBook(await storageWithBook(zoomRecorder()))
    await focusNewRow(wrapper)
    await typeAndTab('5/3')
    await focusField(fieldIn(newRow(wrapper), '相手科目'))
    await typeText('消耗')
    const candidates = candidateTexts(wrapper)
    expect(candidates).not.toBeNull()

    // 押したとき、ブラウザは mousedown が止められていなければ、欄からカーソルを外す
    const pressLikeMouse = async (target: DOMWrapper<Element>) => {
      const pointer = new Event('pointerdown', { bubbles: true, cancelable: true })
      const mouse = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
      target.element.dispatchEvent(pointer)
      if (target.element.dispatchEvent(mouse)) (document.activeElement as HTMLElement).blur()
      await click(target)
    }
    await pressLikeMouse(toggle(wrapper))
    await pressLikeMouse(clickableByName(openPanel(wrapper), '拡大'))

    expect(textOf(toggle(wrapper))).toContain('110%')
    expect(activeFieldName()).toBe('相手科目')
    expect(candidateTexts(wrapper)).toEqual(candidates)
    expect(isDraftRow(newRow(wrapper))).toBe(false)
  })

  it('「＋」で10%大きく、「－」で10%小さくなり、ボタンと開いたところの両方の表示と、webview の倍率が変わる。押しても開いたまま', async () => {
    const recorder = zoomRecorder()
    const { wrapper } = await mountBook(await storageWithBook(recorder))
    await click(toggle(wrapper))

    await click(clickableByName(openPanel(wrapper), '拡大'))

    expect(textOf(toggle(wrapper))).toContain('110%')
    expect(textOf(openPanel(wrapper))).toContain('110%')
    expect(recorder.last()).toBeCloseTo(1.1 * BASE_FACTOR, 10)

    await click(clickableByName(openPanel(wrapper), '縮小'))
    await click(clickableByName(openPanel(wrapper), '縮小'))

    expect(textOf(toggle(wrapper))).toContain('90%')
    expect(textOf(openPanel(wrapper))).toContain('90%')
    expect(recorder.last()).toBeCloseTo(0.9 * BASE_FACTOR, 10)
  })

  it('大きさを変えても、開いたところの場所は開いたときのままで、画面の拡大・縮小を打ち消す倍率だけが変わる', async () => {
    const { wrapper } = await mountBook(await storageWithBook(zoomRecorder()))
    const rect = { top: 10, bottom: 44, left: 900, right: 1000, width: 100, height: 34, x: 900, y: 10 }
    toggle(wrapper).element.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect })
    Object.defineProperty(document.documentElement, 'clientWidth', { value: 1016, configurable: true })
    const style = () => (openPanel(wrapper).element as HTMLElement).style

    try {
      await click(toggle(wrapper))
      // ボタンの下に 6px あけて、右端をそろえる
      expect([style().top, style().right]).toEqual(['50px', '16px'])
      expect(Number(style().getPropertyValue('--panel-zoom'))).toBe(1)

      await click(clickableByName(openPanel(wrapper), '拡大'))
      await click(clickableByName(openPanel(wrapper), '拡大'))
      await arriveZoom(120)
      expect([style().top, style().right]).toEqual(['50px', '16px'])
      expect(Number(style().getPropertyValue('--panel-zoom'))).toBeCloseTo(100 / 120, 10)

      // 120%のまま開き直すと、いまのボタンの場所から決め直す（100%のときの px に直して持つ）
      await click(toggle(wrapper))
      await click(toggle(wrapper))
      expect(parseFloat(style().top)).toBeCloseTo(44 * 1.2 + 6, 10)
      expect(parseFloat(style().right)).toBeCloseTo(16 * 1.2, 10)
    } finally {
      Reflect.deleteProperty(document.documentElement, 'clientWidth')
      window.innerWidth = WINDOW_WIDTH
    }
  })

  it('画面の倍率が遅れて届いても、届いた段に合わせて打ち消し、ちらつかない', async () => {
    const { wrapper } = await mountBook(await storageWithBook(zoomRecorder()))
    // 倍率が届くのを待つ時間を、テストの速さに左右されないようにする
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const panelZoom = () => Number((openPanel(wrapper).element as HTMLElement).style.getPropertyValue('--panel-zoom'))
    try {
      await click(toggle(wrapper))

      // 続けて押しても、倍率が届くまでは変えない
      await click(clickableByName(openPanel(wrapper), '拡大'))
      await click(clickableByName(openPanel(wrapper), '拡大'))
      expect(panelZoom()).toBe(1)
      await arriveZoom(110)
      expect(panelZoom()).toBeCloseTo(100 / 110, 10)
      await arriveZoom(120)
      expect(panelZoom()).toBeCloseTo(100 / 120, 10)

      // 押した順に、1段ずつ遅れて届く
      await click(clickableByName(openPanel(wrapper), '縮小'))
      await click(clickableByName(openPanel(wrapper), '拡大'))
      await arriveZoom(110)
      await click(clickableByName(openPanel(wrapper), '縮小'))
      await arriveZoom(120)
      expect(panelZoom()).toBeCloseTo(100 / 120, 10)
      await arriveZoom(110)
      expect(panelZoom()).toBeCloseTo(100 / 110, 10)

      // 待っている間にウインドウの幅を変えても、段に合わない幅からは求めない
      await click(clickableByName(openPanel(wrapper), '拡大'))
      await arriveZoom(105)
      expect(panelZoom()).toBeCloseTo(100 / 110, 10)

      // 届かないまま0.5秒たったら、選んだ大きさに合わせる
      vi.advanceTimersByTime(499)
      await nextTick()
      expect(panelZoom()).toBeCloseTo(100 / 110, 10)
      vi.advanceTimersByTime(1)
      await nextTick()
      expect(panelZoom()).toBeCloseTo(100 / 120, 10)
    } finally {
      vi.useRealTimers()
      window.innerWidth = WINDOW_WIDTH
    }
  })

  it('ウインドウの幅を変えただけでは、打ち消す倍率を変えない', async () => {
    const { wrapper } = await mountBook(await storageWithBook(zoomRecorder()))
    try {
      await click(toggle(wrapper))
      window.innerWidth = WINDOW_WIDTH / 1.2
      window.dispatchEvent(new Event('resize'))
      await flushPromises()
      expect(Number((openPanel(wrapper).element as HTMLElement).style.getPropertyValue('--panel-zoom'))).toBe(1)
    } finally {
      window.innerWidth = WINDOW_WIDTH
    }
  })

  it('「100%に戻す」で100%に戻る', async () => {
    const recorder = zoomRecorder()
    const { wrapper } = await mountBook(await storageWithBook(recorder))
    await click(toggle(wrapper))
    await click(clickableByName(openPanel(wrapper), '拡大'))
    await click(clickableByName(openPanel(wrapper), '拡大'))
    expect(textOf(toggle(wrapper))).toContain('120%')

    await click(resetButton(openPanel(wrapper)))

    expect(textOf(toggle(wrapper))).toContain('100%')
    expect(recorder.last()).toBe(BASE_FACTOR)
  })

  it('150%では「拡大」、80%では「縮小」を押せず、範囲の外へは出ない', async () => {
    const recorder = zoomRecorder()
    const { wrapper } = await mountBook(await storageWithBook(recorder))
    await click(toggle(wrapper))

    for (let i = 0; i < 5; i += 1) await click(clickableByName(openPanel(wrapper), '拡大'))
    expect(textOf(toggle(wrapper))).toContain('150%')
    expect(isDisabled(clickableByName(openPanel(wrapper), '拡大'))).toBe(true)
    expect(isDisabled(clickableByName(openPanel(wrapper), '縮小'))).toBe(false)
    await click(clickableByName(openPanel(wrapper), '拡大'))
    expect(textOf(toggle(wrapper))).toContain('150%')
    expect(recorder.last()).toBeCloseTo(1.5 * BASE_FACTOR, 10)

    for (let i = 0; i < 7; i += 1) await click(clickableByName(openPanel(wrapper), '縮小'))
    expect(textOf(toggle(wrapper))).toContain('80%')
    expect(isDisabled(clickableByName(openPanel(wrapper), '縮小'))).toBe(true)
    expect(isDisabled(clickableByName(openPanel(wrapper), '拡大'))).toBe(false)
    expect(recorder.last()).toBeCloseTo(0.8 * BASE_FACTOR, 10)
  })

  it('開いたところで Esc を押すと閉じ、focus がボタンに戻る。大きさは変わらない', async () => {
    const { wrapper } = await mountBook(await storageWithBook(zoomRecorder()))
    await click(toggle(wrapper))
    const plus = clickableByName(openPanel(wrapper), '拡大')
    ;(plus.element as HTMLElement).focus()

    await plus.trigger('keydown', { key: 'Escape' })
    await flushPromises()

    expect(panel(wrapper)).toBeNull()
    expect(document.activeElement).toBe(toggle(wrapper).element)
    expect(textOf(toggle(wrapper))).toContain('100%')
  })
})

describe('キー', () => {
  it.each([
    ['⌘+', '+', { metaKey: true, shiftKey: true }, 110],
    ['⌘=', '=', { metaKey: true }, 110],
    ['⌘-', '-', { metaKey: true }, 90],
  ])('%s で大きさが1段変わり、ブラウザの動きを止める', async (_label, key, modifiers, expected) => {
    const recorder = zoomRecorder()
    const { wrapper } = await mountBook(await storageWithBook(recorder))

    const event = await press(key, modifiers)

    expect(event.defaultPrevented).toBe(true)
    expect(textOf(toggle(wrapper))).toContain(`${expected}%`)
    expect(recorder.last()).toBeCloseTo((expected / 100) * BASE_FACTOR, 10)
  })

  it('⌘0 で100%に戻る', async () => {
    const recorder = zoomRecorder()
    const { wrapper } = await mountBook(await storageWithBook(recorder))
    await press('-', { metaKey: true })
    await press('-', { metaKey: true })
    expect(textOf(toggle(wrapper))).toContain('80%')

    const event = await press('0', { metaKey: true })

    expect(event.defaultPrevented).toBe(true)
    expect(textOf(toggle(wrapper))).toContain('100%')
    expect(recorder.last()).toBe(BASE_FACTOR)
  })

  it('はじめの画面でも ⌘+ で大きさが変わる', async () => {
    const recorder = zoomRecorder()
    const { wrapper } = await mountApp(createTestStorage({ setZoomFactor: recorder.setZoomFactor }), NOW)
    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')

    await press('+', { metaKey: true, shiftKey: true })

    expect(recorder.last()).toBeCloseTo(1.1 * BASE_FACTOR, 10)
  })

  it.each([
    ['command の無い +', '+', { shiftKey: true }],
    ['command の無い -', '-', {}],
    ['command の無い 0', '0', {}],
    ['control + command + +', '+', { metaKey: true, ctrlKey: true, shiftKey: true }],
    ['option + command + -', '-', { metaKey: true, altKey: true }],
    ['control の +（command でない）', '+', { ctrlKey: true, shiftKey: true }],
    ['変換中の command + +', '+', { metaKey: true, shiftKey: true, isComposing: true }],
  ])('%s では大きさを変えない', async (_label, key, modifiers) => {
    const recorder = zoomRecorder()
    const { wrapper } = await mountBook(await storageWithBook(recorder))
    const before = recorder.factors.length

    const event = await press(key, modifiers)

    expect(event.defaultPrevented).toBe(false)
    expect(textOf(toggle(wrapper))).toContain('100%')
    expect(recorder.factors.length).toBe(before)
  })
})

describe('メニューバーの「表示」', () => {
  // メニューの項目を選んだこと（保存先の onZoomRequested）を、テストから送れる保存先
  function withZoomRequests(inner: LedgerStorage) {
    const handlers: ((action: ZoomAction) => void)[] = []
    const storage: LedgerStorage = {
      ...inner,
      onZoomRequested(handler: (action: ZoomAction) => void) {
        handlers.push(handler)
        return () => {
          const index = handlers.indexOf(handler)
          if (index !== -1) handlers.splice(index, 1)
        }
      },
    }
    async function request(action: ZoomAction): Promise<void> {
      if (handlers.length !== 1) throw new Error(`メニューの要求を受ける口が${handlers.length}個ある（1個のはず）`)
      handlers[0](action)
      await flushPromises()
    }
    return { storage, request }
  }

  it('「拡大」「縮小」「100%に戻す」で、ボタンと同じ大きさが変わる', async () => {
    const recorder = zoomRecorder()
    const { storage, request } = withZoomRequests(await storageWithBook(recorder))
    const { wrapper } = await mountBook(storage)

    await request('in')
    await request('in')
    expect(textOf(toggle(wrapper))).toContain('120%')
    expect(recorder.last()).toBeCloseTo(1.2 * BASE_FACTOR, 10)

    await request('out')
    expect(textOf(toggle(wrapper))).toContain('110%')

    await request('reset')
    expect(textOf(toggle(wrapper))).toContain('100%')
    expect(recorder.last()).toBe(BASE_FACTOR)
  })

  it('メニューとキーとボタンは、同じ大きさを動かす（キーで変えたあとのメニューは、その続きから変える）', async () => {
    const recorder = zoomRecorder()
    const { storage, request } = withZoomRequests(await storageWithBook(recorder))
    const { wrapper } = await mountBook(storage)

    await press('+', { metaKey: true, shiftKey: true })
    await request('in')
    await click(toggle(wrapper))
    await click(clickableByName(openPanel(wrapper), '拡大'))

    expect(textOf(toggle(wrapper))).toContain('130%')
    expect(recorder.last()).toBeCloseTo(1.3 * BASE_FACTOR, 10)
  })
})

describe('大きさの保存', () => {
  it('変えた大きさはアプリの設定に残り、次に開いたときも同じ大きさで出る', async () => {
    const first = zoomRecorder()
    const storage = await storageWithBook(first)
    const opened = await mountBook(storage)
    await press('+', { metaKey: true, shiftKey: true })
    expect(parseSettings((await storage.readSettings())!)?.zoomPercent).toBe(110)
    opened.wrapper.unmount()

    const second = zoomRecorder()
    const reopened = await mountBook({ ...storage, setZoom: (factor: number) => second.setZoomFactor(factor) })

    expect(second.factors[0]).toBeCloseTo(1.1 * BASE_FACTOR, 10)
    expect(textOf(toggle(reopened.wrapper))).toContain('110%')
  })

  it('設定の表示の大きさが読めない値なら、100%で起動する', async () => {
    const recorder = zoomRecorder()
    const storage = createTestStorage({ setZoomFactor: recorder.setZoomFactor })
    await storage.writeSettings(JSON.stringify({ deviceId: 'd_aaaaaaaaaaaa', deviceName: null, recentBooks: [], lastBook: null, books: {}, zoomPercent: 105 }))

    await mountApp(storage, NOW)

    expect(recorder.factors).toEqual([BASE_FACTOR])
  })
})

describe('帳簿には入れない', () => {
  it('大きさを変えても、帳簿のファイルを書かず、取り消しの履歴にも入らない', async () => {
    const recorder = zoomRecorder()
    const storage = await storageWithBook(recorder)
    const saveText = vi.fn(storage.saveText)
    const { store, wrapper } = await mountBook({ ...storage, saveText })
    const officeBefore = await storage.readText(FOLDER, 'office.json')
    const yearBefore = await storage.readText(FOLDER, `${TEST_YEAR}.json`)
    const savedAtBefore = store.lastSavedAt.value
    saveText.mockClear()

    await press('+', { metaKey: true, shiftKey: true })
    await click(toggle(wrapper))
    await click(clickableByName(openPanel(wrapper), '拡大'))
    await click(resetButton(openPanel(wrapper)))

    expect(saveText).not.toHaveBeenCalled()
    expect(await storage.readText(FOLDER, 'office.json')).toBe(officeBefore)
    expect(await storage.readText(FOLDER, `${TEST_YEAR}.json`)).toBe(yearBefore)
    expect(store.canUndo.value).toBe(false)
    expect(store.lastSavedAt.value).toBe(savedAtBefore)
  })

  it('帳簿を変えたあとに大きさを変えても、取り消しで戻るのは帳簿の変更で、大きさは戻らない', async () => {
    const recorder = zoomRecorder()
    const { store, wrapper } = await mountBook(await storageWithBook(recorder))
    store.applyChange('year', (year) => ({ ...year, vouchers: [...year.vouchers, newCashIncomeVoucher('v_aaaaaaaaaaa1')] }))
    await flushPromises()
    expect(store.canUndo.value).toBe(true)

    await press('+', { metaKey: true, shiftKey: true })
    store.undo()
    await flushPromises()

    expect(store.year.value?.vouchers).toEqual([])
    expect(textOf(toggle(wrapper))).toContain('110%')
  })
})

describe('拡大の方法', () => {
  it('ページの CSS（zoom・文字の大きさ）は変えない（印刷の大きさを変えないため）', async () => {
    const { wrapper } = await mountBook(await storageWithBook(zoomRecorder()))

    await press('+', { metaKey: true, shiftKey: true })
    await click(toggle(wrapper))
    await click(clickableByName(openPanel(wrapper), '拡大'))

    for (const element of [document.documentElement, document.body]) {
      expect(element.style.getPropertyValue('zoom')).toBe('')
      expect(element.style.fontSize).toBe('')
      expect(element.style.transform).toBe('')
    }
  })
})

// 設定の書き込みを止めておける保存先。hold のあとに writeSettings に入った書き込みは、release まで保存先へ進まない。
// writeSettings に入った書き込み（設定の JSON）を、入った順に entered にためる
function gatedSettings(inner: LedgerStorage) {
  let gate: Promise<void> | null = null
  let open = (): void => {}
  const entered: string[] = []
  const storage: LedgerStorage = {
    ...inner,
    async writeSettings(text: string) {
      entered.push(text)
      if (gate !== null) await gate
      await inner.writeSettings(text)
    },
  }
  return {
    storage,
    entered,
    hold(): void {
      gate = new Promise((resolve) => {
        open = resolve
      })
    },
    release(): void {
      gate = null
      open()
    },
  }
}

describe('設定の書き込みが重なったとき', () => {
  async function openedStore() {
    const gated = gatedSettings(await storageWithBook(zoomRecorder()))
    const { store } = await setupStore({ storage: gated.storage })
    const opened = await store.openLedger(FOLDER)
    if (!opened.ok) throw new Error(`帳簿を開けなかった: ${JSON.stringify(opened)}`)
    await flushPromises()
    gated.entered.length = 0
    return { ...gated, store }
  }

  it('見ていた画面の書き込みの途中で大きさを変えても、読み直すと両方が残る', async () => {
    const { storage, store, entered, hold, release } = await openedStore()
    hold()

    const page = store.rememberPage('journal')
    await flushPromises()
    expect(entered).toHaveLength(1)
    const zoom = store.changeZoom('in')
    await flushPromises()
    // 先の書き込みが終わるまで、後の書き込みは保存先へ進まない
    expect(entered).toHaveLength(1)
    release()
    await Promise.all([page, zoom])

    const saved = parseSettings((await storage.readSettings())!)
    expect(saved?.books[FOLDER]).toEqual({ page: 'journal', yearFile: null })
    expect(saved?.zoomPercent).toBe(110)
    expect(store.settings.value?.books[FOLDER]).toEqual({ page: 'journal', yearFile: null })
    expect(store.settings.value?.zoomPercent).toBe(110)
  })

  it('大きさの書き込みの途中で見ていた画面を残しても、読み直すと両方が残る', async () => {
    const { storage, store, entered, hold, release } = await openedStore()
    hold()

    const zoom = store.changeZoom('out')
    await flushPromises()
    expect(entered).toHaveLength(1)
    const page = store.rememberPage('journal')
    await flushPromises()
    expect(entered).toHaveLength(1)
    release()
    await Promise.all([zoom, page])

    const saved = parseSettings((await storage.readSettings())!)
    expect(saved?.books[FOLDER]).toEqual({ page: 'journal', yearFile: null })
    expect(saved?.zoomPercent).toBe(90)
  })

  it('大きさの書き込み中に履歴を1件外しても、読み直すと両方の変更が残る', async () => {
    const { storage, store, entered, hold, release } = await openedStore()
    hold()
    const zoom = store.changeZoom('in')
    await flushPromises()
    const removal = store.removeRecentBook(FOLDER)
    await flushPromises()
    expect(entered).toHaveLength(1)
    release()
    await Promise.all([zoom, removal])

    const saved = parseSettings((await storage.readSettings())!)
    expect(saved).toMatchObject({ zoomPercent: 110, recentBooks: [], lastBook: null })
  })

  it('大きさを続けて変えても、最後の大きさが残る', async () => {
    const { storage, store, entered, hold, release } = await openedStore()
    hold()

    const first = store.changeZoom('in')
    await flushPromises()
    expect(entered).toHaveLength(1)
    const rest = [store.changeZoom('in'), store.changeZoom('in')]
    await flushPromises()
    expect(entered).toHaveLength(1)
    release()
    await Promise.all([first, ...rest])

    expect(parseSettings((await storage.readSettings())!)?.zoomPercent).toBe(130)
  })
})

describe('閉じる・終わるときは、設定の書き込みを待つ', () => {
  // 設定の書き込みを止めておけて、閉じる要求・終了の要求を送れる保存先
  async function exitingStorage() {
    const inner = await storageWithBook(zoomRecorder())
    const gated = gatedSettings(inner)
    const exits = createExitRequests()
    return { inner, ...gated, ...exits, storage: exits.wrap(gated.storage) }
  }

  // 要求の handler が終わったかを見られるようにする
  function tracked(request: Promise<void>) {
    const state = { isSettled: false }
    const done = request.finally(() => {
      state.isSettled = true
    })
    return { state, done }
  }

  async function savedZoomPercent(storage: LedgerStorage): Promise<number | undefined> {
    return parseSettings((await storage.readSettings())!)?.zoomPercent
  }

  // 保留を解いた保存先で開き直し、最初の倍率とヘッダーの表示を見る
  async function expectReopenedAt120(inner: LedgerStorage): Promise<void> {
    const recorder = zoomRecorder()
    const reopened = await mountBook({ ...inner, setZoom: (factor: number) => recorder.setZoomFactor(factor) })
    expect(recorder.factors[0]).toBeCloseTo(1.2 * BASE_FACTOR, 10)
    expect(textOf(toggle(reopened.wrapper))).toContain('120%')
  }

  it('出納帳で大きさを変えてすぐ閉じても、設定を書き終わってから閉じ、開き直すと同じ大きさで出る', async () => {
    const { inner, storage, hold, release, requestClose } = await exitingStorage()
    const opened = await mountBook(storage)
    hold()
    await press('+', { metaKey: true, shiftKey: true })
    await press('+', { metaKey: true, shiftKey: true })

    const closing = tracked(requestClose())
    await flushPromises()
    expect(closing.state.isSettled).toBe(false)
    expect(await savedZoomPercent(inner)).toBe(100)

    release()
    await closing.done
    expect(await savedZoomPercent(inner)).toBe(120)
    opened.wrapper.unmount()

    await expectReopenedAt120(inner)
  })

  it('はじめの画面で大きさを変えてすぐ閉じても、設定を書き終わってから閉じる', async () => {
    const { inner, storage, hold, release, requestClose } = await exitingStorage()
    const opened = await mountApp(storage, NOW)
    expect(textOf(opened.wrapper.get('h1'))).toBe('帳簿を選ぶ')
    hold()
    await press('+', { metaKey: true, shiftKey: true })
    await press('+', { metaKey: true, shiftKey: true })

    const closing = tracked(requestClose())
    await flushPromises()
    expect(closing.state.isSettled).toBe(false)

    release()
    await closing.done
    expect(await savedZoomPercent(inner)).toBe(120)
    opened.wrapper.unmount()

    await expectReopenedAt120(inner)
  })

  it('大きさを変えてすぐ終了しても、設定を書き終わってから終わり、開き直すと同じ大きさで出る', async () => {
    const { inner, storage, hold, release, requestTerminate } = await exitingStorage()
    const opened = await mountBook(storage)
    hold()
    await press('+', { metaKey: true, shiftKey: true })
    await press('+', { metaKey: true, shiftKey: true })

    const terminating = tracked(requestTerminate())
    await flushPromises()
    expect(terminating.state.isSettled).toBe(false)
    expect(await savedZoomPercent(inner)).toBe(100)

    release()
    await terminating.done
    expect(await savedZoomPercent(inner)).toBe(120)
    opened.wrapper.unmount()

    await expectReopenedAt120(inner)
  })

  it('設定の書き込みが失敗しても、終了は取りやめない', async () => {
    const inner = await storageWithBook(zoomRecorder())
    const exits = createExitRequests()
    const failing = { isOn: false }
    const { store } = await setupStore({
      storage: exits.wrap({
        ...inner,
        async writeSettings(text: string) {
          if (failing.isOn) throw new Error('設定を書けない')
          await inner.writeSettings(text)
        },
      }),
    })
    failing.isOn = true

    await expect(store.changeZoom('in')).rejects.toThrow('設定を書けない')

    await expect(exits.requestTerminate()).resolves.toBeUndefined()
  })
})
