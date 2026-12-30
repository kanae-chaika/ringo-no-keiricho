// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, onTestFinished } from 'vitest'
import { compileStyle, parse } from 'vue/compiler-sfc'
import CandidateInput from '../../src/components/CandidateInput.vue'
import candidateInputSource from '../../src/components/CandidateInput.vue?raw'
import type { CandidateItem } from '../../src/components/CandidateInput.vue'

enableAutoUnmount(afterEach)

// order「2. 日本語の変換中のキーで入力が進まないようにする」の、候補の欄の部品のテスト。
// 変換中のキー（isComposing が真、または keyCode が 229）では、候補を確定せず（choose を知らせない）、一覧も閉じない。
// 比べるため、変換中でない同じキーでは候補を確定することも確かめる。

const ITEMS: CandidateItem[] = [
  { id: 'k_901', kana: 'TSUUSHINHI', name: '架空の通信費' },
  { id: 'k_902', kana: 'SHOUMOUHINHI', name: '架空の消耗品費' },
]

type ComposingKind = 'isComposing' | 'keyCode229'

// 欄の文字は、親が v-model で持つのと同じように、知らせた値を props へ戻す。
function mountCandidate(options: { isFreeText?: boolean; predicted?: CandidateItem | null } = {}) {
  const wrapper = mount(CandidateInput, {
    attachTo: document.body,
    props: {
      label: '相手科目',
      itemKind: '勘定科目',
      items: ITEMS,
      predicted: options.predicted ?? null,
      isFreeText: options.isFreeText ?? false,
      isListOpenedOnFocus: false,
      modelValue: '',
      'onUpdate:modelValue': (value: string) => wrapper.setProps({ modelValue: value }),
    },
  })
  return wrapper
}

async function typeInto(wrapper: ReturnType<typeof mountCandidate>, text: string): Promise<void> {
  const input = wrapper.get('input')
  ;(input.element as HTMLInputElement).value = text
  await input.trigger('input')
  await flushPromises()
}

async function keydown(wrapper: ReturnType<typeof mountCandidate>, key: string, kind: ComposingKind | null): Promise<KeyboardEvent> {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, isComposing: kind === 'isComposing' })
  if (kind === 'keyCode229') Object.defineProperty(event, 'keyCode', { value: 229 })
  wrapper.get('input').element.dispatchEvent(event)
  await flushPromises()
  return event
}

const isListShown = (wrapper: ReturnType<typeof mountCandidate>): boolean => wrapper.find('[role="listbox"]').exists()

describe.each<ComposingKind>(['isComposing', 'keyCode229'])('候補の欄の、日本語の変換中のキー（%s）', (kind) => {
  it('一覧で候補を選んでいるときに変換中の return を押しても、候補を確定せず、一覧は開いたまま', async () => {
    const wrapper = mountCandidate()
    await typeInto(wrapper, 'ts')
    expect(isListShown(wrapper)).toBe(true)

    const event = await keydown(wrapper, 'Enter', kind)

    expect(wrapper.emitted('choose')).toBeUndefined()
    expect(isListShown(wrapper)).toBe(true)
    expect(event.defaultPrevented).toBe(false)
  })

  it('打ちかけの文字があるときに変換中の tab を押しても、候補を確定せず、一覧は開いたまま', async () => {
    const wrapper = mountCandidate()
    await typeInto(wrapper, 'ts')

    await keydown(wrapper, 'Tab', kind)

    expect(wrapper.emitted('choose')).toBeUndefined()
    expect(isListShown(wrapper)).toBe(true)
  })

  it('空のまま変換中の tab を押しても、入る予定の値を確定しない', async () => {
    const wrapper = mountCandidate({ predicted: ITEMS[1] })

    await keydown(wrapper, 'Tab', kind)

    expect(wrapper.emitted('choose')).toBeUndefined()
  })

  it('空のまま変換中の return を押しても、一覧を開かない', async () => {
    const wrapper = mountCandidate()

    const event = await keydown(wrapper, 'Enter', kind)

    expect(isListShown(wrapper)).toBe(false)
    expect(event.defaultPrevented).toBe(false)
  })

  it('一覧を開いているときに変換中の esc・↓ を押しても、一覧を閉じず、選んでいる候補も動かさない', async () => {
    const wrapper = mountCandidate({ isFreeText: true })
    await typeInto(wrapper, '架空')

    const down = await keydown(wrapper, 'ArrowDown', kind)
    const escape = await keydown(wrapper, 'Escape', kind)

    expect(isListShown(wrapper)).toBe(true)
    expect(wrapper.findAll('[role="option"][aria-selected="true"]')).toHaveLength(0)
    expect(down.defaultPrevented).toBe(false)
    expect(escape.defaultPrevented).toBe(false)
  })
})

describe('候補の欄の、変換中でないキー（変換中のキーとの比べ）', () => {
  it('一覧で候補を選んでいるときの return は、候補を確定して一覧を閉じる', async () => {
    const wrapper = mountCandidate()
    await typeInto(wrapper, 'ts')

    await keydown(wrapper, 'Enter', null)

    expect(wrapper.emitted('choose')).toEqual([[ITEMS[0]]])
    expect(isListShown(wrapper)).toBe(false)
  })

  it('打ちかけの文字があるときの tab は、合う先頭の候補を確定する', async () => {
    const wrapper = mountCandidate()
    await typeInto(wrapper, 'ts')

    await keydown(wrapper, 'Tab', null)

    expect(wrapper.emitted('choose')).toEqual([[ITEMS[0]]])
  })

  it('keyCode が 229 でない数字の keyCode の return は、変換中として扱わない', async () => {
    const wrapper = mountCandidate()
    await typeInto(wrapper, 'ts')
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
    Object.defineProperty(event, 'keyCode', { value: 13 })

    wrapper.get('input').element.dispatchEvent(event)
    await flushPromises()

    expect(wrapper.emitted('choose')).toEqual([[ITEMS[0]]])
  })
})

// order「5. 候補の一覧の高さとスクロール」。
// happy-dom は配置を計算しないので、一覧と候補の位置と高さは、行の高さを決めて差し替える（候補1つ 30px、一覧の見える高さ 90px＝3つ分）。
describe('候補が多いときの一覧', () => {
  const MANY_ITEMS: CandidateItem[] = Array.from({ length: 12 }, (_, index) => ({
    id: `k_${String(index + 1).padStart(3, '0')}`,
    kana: `KAKUU${index + 1}`,
    name: `架空の科目${index + 1}`,
  }))
  const OPTION_HEIGHT = 30
  const LIST_HEIGHT = 90
  const LIST_TOP = 100

  function mountMany() {
    return mount(CandidateInput, {
      attachTo: document.body,
      props: {
        label: '相手科目',
        itemKind: '勘定科目',
        items: MANY_ITEMS,
        predicted: null,
        isFreeText: false,
        isListOpenedOnFocus: false,
        modelValue: '',
      },
    })
  }

  function listboxOf(wrapper: ReturnType<typeof mountMany>): HTMLElement {
    return wrapper.get('[role="listbox"]').element as HTMLElement
  }

  // 一覧の中の候補の位置（offsetTop・offsetHeight）と、画面での位置（getBoundingClientRect。一覧のスクロールの分だけずれる）を差し替える
  function layOut(wrapper: ReturnType<typeof mountMany>): void {
    const listbox = listboxOf(wrapper)
    Object.defineProperty(listbox, 'clientHeight', { configurable: true, get: () => LIST_HEIGHT })
    Object.defineProperty(listbox, 'scrollHeight', { configurable: true, get: () => OPTION_HEIGHT * MANY_ITEMS.length })
    listbox.getBoundingClientRect = () => new DOMRect(0, LIST_TOP, 340, LIST_HEIGHT)
    wrapper.findAll('[role="option"]').forEach((option, index) => {
      const element = option.element as HTMLElement
      Object.defineProperty(element, 'offsetTop', { configurable: true, get: () => index * OPTION_HEIGHT })
      Object.defineProperty(element, 'offsetHeight', { configurable: true, get: () => OPTION_HEIGHT })
      element.getBoundingClientRect = () => new DOMRect(0, LIST_TOP + index * OPTION_HEIGHT - listbox.scrollTop, 340, OPTION_HEIGHT)
    })
  }

  // 選んでいる候補の上端と下端が、一覧の見えている範囲（scrollTop から見える高さの分）に入っているか
  function isSelectedOptionVisible(wrapper: ReturnType<typeof mountMany>): boolean {
    const options = wrapper.findAll('[role="option"]')
    const index = options.findIndex((option) => option.attributes('aria-selected') === 'true')
    if (index === -1) throw new Error('選んでいる候補がない')
    const scrollTop = listboxOf(wrapper).scrollTop
    const top = index * OPTION_HEIGHT
    return top >= scrollTop && top + OPTION_HEIGHT <= scrollTop + LIST_HEIGHT
  }

  async function openAll(wrapper: ReturnType<typeof mountMany>): Promise<void> {
    await keydown(wrapper, 'Enter', null)
    expect(isListShown(wrapper)).toBe(true)
    layOut(wrapper)
  }

  it('↓ で見えている範囲より下の候補を選ぶと、その候補が見える位置まで一覧がスクロールする', async () => {
    const wrapper = mountMany()
    await openAll(wrapper)

    for (let step = 0; step < 6; step += 1) await keydown(wrapper, 'ArrowDown', null)

    expect(wrapper.findAll('[role="option"]')[5].attributes('aria-selected')).toBe('true')
    expect(listboxOf(wrapper).scrollTop).toBeGreaterThan(0)
    expect(isSelectedOptionVisible(wrapper)).toBe(true)
  })

  it('↑ で見えている範囲より上の候補へ戻ると、その候補が見える位置まで一覧が戻る', async () => {
    const wrapper = mountMany()
    await openAll(wrapper)
    for (let step = 0; step < 8; step += 1) await keydown(wrapper, 'ArrowDown', null)
    const scrolledDown = listboxOf(wrapper).scrollTop

    for (let step = 0; step < 7; step += 1) await keydown(wrapper, 'ArrowUp', null)

    expect(wrapper.findAll('[role="option"]')[0].attributes('aria-selected')).toBe('true')
    expect(listboxOf(wrapper).scrollTop).toBeLessThan(scrolledDown)
    expect(isSelectedOptionVisible(wrapper)).toBe(true)
  })

  it('見えている範囲の中で選ぶ候補を動かしても、一覧はスクロールしない', async () => {
    const wrapper = mountMany()
    await openAll(wrapper)

    await keydown(wrapper, 'ArrowDown', null)
    await keydown(wrapper, 'ArrowDown', null)

    expect(wrapper.findAll('[role="option"]')[1].attributes('aria-selected')).toBe('true')
    expect(listboxOf(wrapper).scrollTop).toBe(0)
  })

  it('候補の並びに高さの上限があり、上限を超える分はスクロールで見られる', async () => {
    const wrapper = mountMany()
    await openAll(wrapper)
    const style = await applyComponentStyles(wrapper.element)
    onTestFinished(() => style.remove())

    // 候補の並び（listbox）から一覧の枠（.popup）までで、縦にスクロールできる要素を探す
    const popup = wrapper.get('.popup').element
    let scroller: Element | null = listboxOf(wrapper)
    while (scroller !== null && !['auto', 'scroll'].includes(getComputedStyle(scroller).overflowY)) {
      scroller = scroller === popup ? null : scroller.parentElement
    }
    if (scroller === null) throw new Error('候補の並びから一覧の枠までに、縦にスクロールできる要素がない')
    expect(getComputedStyle(scroller).maxHeight).not.toBe('none')
    expect(getComputedStyle(scroller).maxHeight).not.toBe('')
  })
})

// order「5. 候補の一覧の高さとスクロール」の、欄がウインドウの下のほうにあるとき（表のいちばん下の新しい行など）。
// 一覧全体と、↓・↑ で選んだ候補が、ウインドウの中に見えることを確かめる。
// happy-dom は配置を計算しないので、高さを要素の役目ごとに決めて差し替える。一覧を開く前から効くよう、要素の型（prototype）で差し替える。
//   候補1つ 30px。見出し 30px、キーの説明と枠 30px（合わせて 60px）。
//   候補の並びの見える高さは「候補の数 × 30」「候補8つ分」「並びに付いた max-height（あれば）」のいちばん小さい値。
describe('欄がウインドウの下のほうにあるときの、候補の一覧', () => {
  const MANY_ITEMS: CandidateItem[] = Array.from({ length: 12 }, (_, index) => ({
    id: `k_${String(index + 1).padStart(3, '0')}`,
    kana: `KAKUU${index + 1}`,
    name: `架空の科目${index + 1}`,
  }))
  const OPTION_HEIGHT = 30
  const HEAD_HEIGHT = 30
  const CHROME_HEIGHT = 60
  const VISIBLE_OPTIONS = 8

  type FieldRect = { top: number; bottom: number }
  let windowHeight = 820
  let fieldRect: FieldRect = { top: 0, bottom: 0 }

  function visibleListHeight(listbox: HTMLElement): number {
    const inlineMax = listbox.style.maxHeight === '' ? Infinity : parseFloat(listbox.style.maxHeight)
    return Math.min(listbox.children.length * OPTION_HEIGHT, VISIBLE_OPTIONS * OPTION_HEIGHT, inlineMax)
  }

  function fakeOffsetHeight(element: HTMLElement): number {
    if (element.getAttribute('role') === 'option') return OPTION_HEIGHT
    if (element.getAttribute('role') === 'listbox') return visibleListHeight(element)
    if (element.classList.contains('popup')) {
      const listbox = element.querySelector<HTMLElement>('[role="listbox"]')
      return CHROME_HEIGHT + (listbox === null ? 0 : visibleListHeight(listbox))
    }
    return 0
  }

  // 差し替えた性質を、テストの終わりに元へ戻す
  function replaceProperty(target: object, name: string, descriptor: PropertyDescriptor): void {
    const original = Object.getOwnPropertyDescriptor(target, name)
    Object.defineProperty(target, name, { configurable: true, ...descriptor })
    onTestFinished(() => {
      if (original === undefined) delete (target as Record<string, unknown>)[name]
      else Object.defineProperty(target, name, original)
    })
  }

  function fakeLayout(initial: { windowHeight: number; field: FieldRect }): void {
    windowHeight = initial.windowHeight
    fieldRect = initial.field
    replaceProperty(window, 'innerHeight', { get: () => windowHeight })
    replaceProperty(HTMLElement.prototype, 'offsetHeight', {
      get(this: HTMLElement) {
        return fakeOffsetHeight(this)
      },
    })
    replaceProperty(HTMLElement.prototype, 'offsetTop', {
      get(this: HTMLElement) {
        if (this.getAttribute('role') !== 'option') return 0
        return Array.prototype.indexOf.call(this.parentElement?.children ?? [], this) * OPTION_HEIGHT
      },
    })
    replaceProperty(HTMLElement.prototype, 'clientHeight', {
      get(this: HTMLElement) {
        return this.getAttribute('role') === 'listbox' ? visibleListHeight(this) : 0
      },
    })
    replaceProperty(HTMLElement.prototype, 'scrollHeight', {
      get(this: HTMLElement) {
        return this.getAttribute('role') === 'listbox' ? this.children.length * OPTION_HEIGHT : 0
      },
    })
  }

  function mountAtField() {
    const wrapper = mount(CandidateInput, {
      attachTo: document.body,
      props: {
        label: '相手科目',
        itemKind: '勘定科目',
        items: MANY_ITEMS,
        predicted: null,
        isFreeText: false,
        isListOpenedOnFocus: false,
        modelValue: '',
        'onUpdate:modelValue': (value: string) => wrapper.setProps({ modelValue: value }),
      },
    })
    wrapper.get('input').element.getBoundingClientRect = () =>
      new DOMRect(40, fieldRect.top, 160, fieldRect.bottom - fieldRect.top)
    return wrapper
  }

  // 一覧の枠の、ウインドウに対する上端と下端（inline の top・bottom と、枠の高さから出す）
  function popupBox(wrapper: ReturnType<typeof mountAtField>): { top: number; bottom: number } {
    const popup = wrapper.get('.popup').element as HTMLElement
    const height = fakeOffsetHeight(popup)
    if (popup.style.top !== '') {
      const top = parseFloat(popup.style.top)
      return { top, bottom: top + height }
    }
    if (popup.style.bottom !== '') {
      const bottom = windowHeight - parseFloat(popup.style.bottom)
      return { top: bottom - height, bottom }
    }
    throw new Error('一覧の枠に、縦の位置の指定がない')
  }

  function expectPopupInsideWindow(wrapper: ReturnType<typeof mountAtField>): void {
    const box = popupBox(wrapper)
    expect(box.top).toBeGreaterThanOrEqual(0)
    expect(box.bottom).toBeLessThanOrEqual(windowHeight)
  }

  // 選んでいる候補の、ウインドウに対する上端と下端が、ウインドウの中と、候補の並びの見えている範囲の中にあるか
  function expectSelectedOptionVisible(wrapper: ReturnType<typeof mountAtField>): void {
    const listbox = wrapper.get('[role="listbox"]').element as HTMLElement
    const index = wrapper.findAll('[role="option"]').findIndex((option) => option.attributes('aria-selected') === 'true')
    expect(index).toBeGreaterThanOrEqual(0)
    const listTop = popupBox(wrapper).top + HEAD_HEIGHT
    const top = listTop + index * OPTION_HEIGHT - listbox.scrollTop
    const bottom = top + OPTION_HEIGHT
    expect(top).toBeGreaterThanOrEqual(Math.max(0, listTop))
    expect(bottom).toBeLessThanOrEqual(Math.min(windowHeight, listTop + visibleListHeight(listbox)))
  }

  async function openAll(wrapper: ReturnType<typeof mountAtField>): Promise<void> {
    await keydown(wrapper, 'Enter', null)
    expect(isListShown(wrapper)).toBe(true)
  }

  async function walkAllOptions(wrapper: ReturnType<typeof mountAtField>): Promise<void> {
    for (let step = 0; step < MANY_ITEMS.length; step += 1) {
      await keydown(wrapper, 'ArrowDown', null)
      expectSelectedOptionVisible(wrapper)
    }
    expect(wrapper.findAll('[role="option"]')[MANY_ITEMS.length - 1].attributes('aria-selected')).toBe('true')
    for (let step = 0; step < MANY_ITEMS.length - 1; step += 1) {
      await keydown(wrapper, 'ArrowUp', null)
      expectSelectedOptionVisible(wrapper)
    }
    expect(wrapper.findAll('[role="option"]')[0].attributes('aria-selected')).toBe('true')
  }

  it('欄の下に一覧が入る空きがあれば、今までどおり欄の真下に出し、並びに追加の上限を付けない', async () => {
    fakeLayout({ windowHeight: 820, field: { top: 172, bottom: 200 } })
    const wrapper = mountAtField()

    await openAll(wrapper)

    expect(popupBox(wrapper).top).toBe(204)
    expect((wrapper.get('[role="listbox"]').element as HTMLElement).style.maxHeight).toBe('')
  })

  it('下に全部入らなくても、候補が2つ以上見えるなら、上のほうが広くても、並びを縮めて下に出す', async () => {
    fakeLayout({ windowHeight: 820, field: { top: 612, bottom: 640 } })
    const wrapper = mountAtField()

    await openAll(wrapper)

    expect(popupBox(wrapper).top).toBe(644)
    expectPopupInsideWindow(wrapper)
    await walkAllOptions(wrapper)
  })

  it('欄の下に空きが足りないとき、一覧全体がウインドウの中に出て、↓・↑ で選んだ候補がウインドウの中に見える', async () => {
    fakeLayout({ windowHeight: 820, field: { top: 762, bottom: 790 } })
    const wrapper = mountAtField()

    await openAll(wrapper)

    expectPopupInsideWindow(wrapper)
    await walkAllOptions(wrapper)
  })

  it('欄の上にも下にも一覧全体が入らないとき、広いほうの空きに収め、↓・↑ で最後の候補まで見える', async () => {
    fakeLayout({ windowHeight: 300, field: { top: 140, bottom: 168 } })
    const wrapper = mountAtField()

    await openAll(wrapper)

    expectPopupInsideWindow(wrapper)
    await walkAllOptions(wrapper)
  })

  it('一覧を開いたまま中身のスクロールやウインドウの大きさの変更で欄が動いても、一覧はウインドウの中に収まる', async () => {
    fakeLayout({ windowHeight: 820, field: { top: 172, bottom: 200 } })
    const wrapper = mountAtField()
    await openAll(wrapper)
    const before = popupBox(wrapper)

    // 欄が動かないスクロールでは、一覧も動かない
    document.body.dispatchEvent(new Event('scroll'))
    await flushPromises()
    expect(popupBox(wrapper)).toEqual(before)

    fieldRect = { top: 762, bottom: 790 }
    document.body.dispatchEvent(new Event('scroll'))
    await flushPromises()
    expectPopupInsideWindow(wrapper)
    await walkAllOptions(wrapper)

    windowHeight = 300
    fieldRect = { top: 140, bottom: 168 }
    window.dispatchEvent(new Event('resize'))
    await flushPromises()
    expectPopupInsideWindow(wrapper)
    await walkAllOptions(wrapper)
  })

  it('一覧を開いたまま文字を変えて候補が増えても、一覧はウインドウの中に収まる', async () => {
    fakeLayout({ windowHeight: 820, field: { top: 592, bottom: 620 } })
    const wrapper = mountAtField()
    await typeInto(wrapper, '架空の科目12')
    expect(wrapper.findAll('[role="option"]')).toHaveLength(1)
    expectPopupInsideWindow(wrapper)

    await typeInto(wrapper, '架空')

    expect(wrapper.findAll('[role="option"]')).toHaveLength(MANY_ITEMS.length)
    expectPopupInsideWindow(wrapper)
    expectSelectedOptionVisible(wrapper)
  })
})

// 部品の <style scoped> を、マウントした要素に付いている scope の属性（data-v-…）で組み立て、文書に入れる。
// Vitest は .vue の CSS を読み込まないので、happy-dom の getComputedStyle で規則を見るために、ここで入れる。
async function applyComponentStyles(root: Element): Promise<HTMLStyleElement> {
  const scopeAttribute = Array.from(root.attributes).find((attribute) => attribute.name.startsWith('data-v-'))
  if (scopeAttribute === undefined) throw new Error('部品の要素に scope の属性がない')
  const { descriptor } = parse(candidateInputSource)
  const css = descriptor.styles
    .map((style) => compileStyle({ source: style.content, filename: 'CandidateInput.vue', id: scopeAttribute.name, scoped: style.scoped }).code)
    .join('\n')
  const element = document.createElement('style')
  element.textContent = css
  document.head.appendChild(element)
  await flushPromises()
  return element
}
