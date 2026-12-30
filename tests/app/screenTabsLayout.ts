// 開いた画面のタブ（src/components/ScreenTabs.vue）の、横にスクロールするテストで使う、タブの並びの大きさの差し替え。
// happy-dom は大きさを計算しないので、タブの並び（[role="tablist"][aria-label="開いている画面"]）と、その中のタブの位置を決まった値にする。
// タブを足す・閉じると要素が作り直されるので、要素ごとではなく HTMLElement.prototype の上で差し替える（candidate-input.test.ts の layOut と同じ考え方）。
//   タブの並び: clientWidth は listWidth、scrollWidth はタブの数の分、画面での位置は left 0 から listWidth まで。
//     scrollLeft は、実際のブラウザと同じく 0 から（scrollWidth − clientWidth）までに収める
//   タブ（並びの直下の要素。× を含む）: 左から順に TAB_STEP ずつ並ぶ。幅は TAB_WIDTH。
//     offsetLeft は並びの左端から、getBoundingClientRect は並びのスクロールの分だけずれる
//   タブの中の名前のボタン（role="tab"）: タブと同じ左端で、× の分（MARK_WIDTH）だけ狭い
// タブの動かし方は、タブの並びの scrollLeft だけを変える形を前提にする（scrollIntoView は、外側のスクロールできる領域まで動かすことがあるため）。

export const TAB_WIDTH = 100
export const TAB_GAP = 4
export const TAB_STEP = TAB_WIDTH + TAB_GAP
export const MARK_WIDTH = 24
const LIST_HEIGHT = 30

const LIST_SELECTOR = '[role="tablist"][aria-label="開いている画面"]'

type Restore = () => void

function isTabList(element: Element): boolean {
  return element.matches(LIST_SELECTOR)
}

// タブの並びの直下のタブなら、その並びと、左からの番号
function tabItemOf(element: Element): { list: HTMLElement; index: number } | null {
  const list = element.parentElement
  if (list === null || !isTabList(list)) return null
  return { list, index: Array.from(list.children).indexOf(element) }
}

// 名前のボタンなら、そのタブの並びと番号
function tabButtonOf(element: Element): { list: HTMLElement; index: number } | null {
  if (element.getAttribute('role') !== 'tab') return null
  const item = element.parentElement
  return item === null ? null : tabItemOf(item)
}

const NAMES = ['clientWidth', 'scrollWidth', 'scrollLeft', 'offsetLeft', 'offsetWidth'] as const

// 差し替える前の、その名前の定義（HTMLElement.prototype から上へたどって最初に見つかるもの）
function inheritedDescriptor(name: string): PropertyDescriptor | undefined {
  for (let current: object | null = HTMLElement.prototype; current !== null; current = Object.getPrototypeOf(current)) {
    const found = Object.getOwnPropertyDescriptor(current, name)
    if (found !== undefined) return found
  }
  return undefined
}

export function layOutScreenTabs(listWidth: number): Restore {
  const proto = HTMLElement.prototype
  const own = Object.fromEntries(NAMES.map((name) => [name, Object.getOwnPropertyDescriptor(proto, name)])) as Record<(typeof NAMES)[number], PropertyDescriptor | undefined>
  const originals = {
    clientWidth: inheritedDescriptor('clientWidth'),
    scrollWidth: inheritedDescriptor('scrollWidth'),
    scrollLeft: inheritedDescriptor('scrollLeft'),
    offsetLeft: inheritedDescriptor('offsetLeft'),
    offsetWidth: inheritedDescriptor('offsetWidth'),
    getBoundingClientRect: proto.getBoundingClientRect,
  }
  const ownRect = Object.getOwnPropertyDescriptor(proto, 'getBoundingClientRect')
  const scrolled = new WeakMap<Element, number>()
  const scrollLeftOf = (list: Element): number => scrolled.get(list) ?? 0
  const scrollWidthOf = (list: Element): number => Math.max(listWidth, list.children.length * TAB_STEP - TAB_GAP)

  function call(descriptor: PropertyDescriptor | undefined, self: unknown): number {
    return (descriptor?.get?.call(self) as number | undefined) ?? 0
  }

  Object.defineProperty(proto, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return isTabList(this) ? listWidth : call(originals.clientWidth, this)
    },
  })
  Object.defineProperty(proto, 'scrollWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return isTabList(this) ? scrollWidthOf(this) : call(originals.scrollWidth, this)
    },
  })
  Object.defineProperty(proto, 'scrollLeft', {
    configurable: true,
    get(this: HTMLElement) {
      return isTabList(this) ? scrollLeftOf(this) : call(originals.scrollLeft, this)
    },
    set(this: HTMLElement, value: number) {
      if (isTabList(this)) scrolled.set(this, Math.min(Math.max(0, value), scrollWidthOf(this) - listWidth))
      else originals.scrollLeft?.set?.call(this, value)
    },
  })
  Object.defineProperty(proto, 'offsetLeft', {
    configurable: true,
    get(this: HTMLElement) {
      const tab = tabItemOf(this) ?? tabButtonOf(this)
      return tab === null ? call(originals.offsetLeft, this) : tab.index * TAB_STEP
    },
  })
  Object.defineProperty(proto, 'offsetWidth', {
    configurable: true,
    get(this: HTMLElement) {
      if (tabItemOf(this) !== null) return TAB_WIDTH
      if (tabButtonOf(this) !== null) return TAB_WIDTH - MARK_WIDTH
      return call(originals.offsetWidth, this)
    },
  })
  proto.getBoundingClientRect = function (this: HTMLElement): DOMRect {
    if (isTabList(this)) return new DOMRect(0, 0, listWidth, LIST_HEIGHT)
    const item = tabItemOf(this)
    if (item !== null) return new DOMRect(item.index * TAB_STEP - scrollLeftOf(item.list), 0, TAB_WIDTH, LIST_HEIGHT)
    const button = tabButtonOf(this)
    if (button !== null) return new DOMRect(button.index * TAB_STEP - scrollLeftOf(button.list), 0, TAB_WIDTH - MARK_WIDTH, LIST_HEIGHT)
    return originals.getBoundingClientRect.call(this)
  }

  return () => {
    for (const name of NAMES) {
      const saved = own[name]
      if (saved === undefined) delete (proto as unknown as Record<string, unknown>)[name]
      else Object.defineProperty(proto, name, saved)
    }
    if (ownRect === undefined) delete (proto as unknown as Record<string, unknown>).getBoundingClientRect
    else Object.defineProperty(proto, 'getBoundingClientRect', ownRect)
  }
}

// その並びで、選んでいるタブ（× を含む）が、左端から右端まで見えているか
export function isCurrentTabWhollyVisible(list: Element): boolean {
  const items = Array.from(list.children)
  const index = items.findIndex((item) => item.querySelector('[role="tab"][aria-selected="true"]') !== null)
  if (index === -1) throw new Error('選んでいるタブがない')
  const left = index * TAB_STEP - (list as HTMLElement).scrollLeft
  return left >= 0 && left + TAB_WIDTH <= (list as HTMLElement).clientWidth
}
