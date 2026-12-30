// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { h, shallowRef, unref } from 'vue'
import type { MaybeRef } from 'vue'
import DropdownMenu from '../../src/components/DropdownMenu.vue'
import { press } from './cashbookInput'
import { click, clickableByName, compact, hasClickable } from './mountApp'

enableAutoUnmount(afterEach)

// 押すと下に一覧が開く部品（要件定義.md 4章「キーの動き」）。期間・勘定科目の絞り込み・履歴の日付・書き出し（CSV）・出納帳の追加が使う。
// 項目は使う側が既定のスロットに置き、スロットの close で閉じる。
type Item = { name: string; isChecked?: boolean; isDisabled?: boolean; isFocusKept?: boolean }

const ITEMS: Item[] = [{ name: '1つ目' }, { name: '2つ目' }, { name: '3つ目' }]

type MountOptions = { props?: Record<string, unknown>; attrs?: Record<string, unknown>; items?: MaybeRef<Item[]> }

// focus を確かめるため、文書につないでマウントする
function mountMenu({ props = {}, attrs = {}, items = ITEMS }: MountOptions = {}) {
  return mount(DropdownMenu, {
    props: { toggleText: '表示：すべて', ...props },
    attrs,
    attachTo: document.body,
    slots: {
      default: ({ close }: { close: (options?: { isFocusReturned?: boolean }) => void }) =>
        unref(items).map((item) =>
          h(
            'button',
            {
              type: 'button',
              role: 'menuitemradio',
              class: 'option',
              'aria-checked': item.isChecked === true,
              disabled: item.isDisabled === true,
              onClick: () => (item.isFocusKept === true ? close({ isFocusReturned: false }) : close()),
            },
            item.name,
          ),
        ),
    },
  })
}

type Mounted = ReturnType<typeof mountMenu>

const toggleOf = (wrapper: Mounted) => clickableByName(wrapper, '表示：すべて')
const isListShown = (wrapper: Mounted): boolean => wrapper.find('[role="menu"]').exists()
const focusedText = (): string => compact(document.activeElement?.textContent ?? '')

function keydown(target: Element, key: string): KeyboardEvent {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}

// 一覧の外に置く、押せる要素
function outsideButton(): HTMLButtonElement {
  const button = document.createElement('button')
  button.textContent = '外のボタン'
  document.body.append(button)
  return button
}

describe('押すと開く一覧の部品', () => {
  it('ボタンを押すと一覧が開き、もう一度押すと閉じて、ボタンに focus が戻る', async () => {
    const wrapper = mountMenu()
    const toggle = toggleOf(wrapper)
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(isListShown(wrapper)).toBe(false)

    await click(toggle)
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.findAll('[role="menu"] .option').map((item) => item.text())).toEqual(['1つ目', '2つ目', '3つ目'])

    await click(toggle)
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(isListShown(wrapper)).toBe(false)
    expect(document.activeElement).toBe(toggle.element)
  })

  it('開くと、選んでいる項目に focus が移る', async () => {
    const wrapper = mountMenu({ items: [{ name: '1つ目' }, { name: '2つ目', isChecked: true }, { name: '3つ目' }] })

    await click(toggleOf(wrapper))

    expect(focusedText()).toBe('2つ目')
  })

  it('選んでいる項目が無ければ、押せない項目を飛ばした最初の項目に focus が移る', async () => {
    const wrapper = mountMenu({ items: [{ name: '押せない項目', isDisabled: true }, { name: '1つ目' }, { name: '2つ目' }] })

    await click(toggleOf(wrapper))

    expect(focusedText()).toBe('1つ目')
  })

  it('↓・↑ で次・前の項目へ移り、端では止まる', async () => {
    const wrapper = mountMenu()
    await click(toggleOf(wrapper))
    expect(focusedText()).toBe('1つ目')

    await press('ArrowUp')
    expect(focusedText()).toBe('1つ目')
    await press('ArrowDown')
    expect(focusedText()).toBe('2つ目')
    await press('ArrowDown')
    await press('ArrowDown')
    expect(focusedText()).toBe('3つ目')
    await press('ArrowUp')
    expect(focusedText()).toBe('2つ目')
  })

  it('開いているときに esc を押すと閉じ、ボタンに focus が戻り、既定の動作を止めた印を付ける', async () => {
    const wrapper = mountMenu()
    const toggle = toggleOf(wrapper)
    await click(toggle)

    const event = keydown(document.activeElement as Element, 'Escape')
    await flushPromises()

    expect(isListShown(wrapper)).toBe(false)
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(toggle.element)
    expect(event.defaultPrevented).toBe(true)
  })

  it('閉じているときの esc では、既定の動作を止めない（画面の esc に任せる）', async () => {
    const wrapper = mountMenu()
    const toggle = toggleOf(wrapper)
    ;(toggle.element as HTMLElement).focus()

    const event = keydown(toggle.element, 'Escape')
    await flushPromises()

    expect(event.defaultPrevented).toBe(false)
    expect(isListShown(wrapper)).toBe(false)
  })

  it('一覧の中を押しても閉じず、外側を押すと閉じる。focus はボタンへ戻さない', async () => {
    const wrapper = mountMenu()
    const toggle = toggleOf(wrapper)
    await click(toggle)

    await clickableByName(wrapper, '2つ目').trigger('pointerdown')
    expect(isListShown(wrapper)).toBe(true)

    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()

    expect(isListShown(wrapper)).toBe(false)
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).not.toBe(toggle.element)
  })

  it('一覧の外へ focus が移ると閉じ、focus は移った先に残る', async () => {
    const wrapper = mountMenu()
    const outside = outsideButton()
    await click(toggleOf(wrapper))

    outside.focus()
    await flushPromises()

    expect(isListShown(wrapper)).toBe(false)
    expect(document.activeElement).toBe(outside)
    outside.remove()
  })

  it.each([false, true])('項目の到着前に Tab で一覧の外へ移ると閉じる（Shift: %s）', async shiftKey => {
    const items = shallowRef<Item[]>([])
    const wrapper = mountMenu({ items })
    const toggle = toggleOf(wrapper)
    const outside = outsideButton()
    if (shiftKey) wrapper.element.before(outside)
    try {
      ;(toggle.element as HTMLButtonElement).focus()
      await click(toggle)
      expect(isListShown(wrapper)).toBe(true)
      expect(document.activeElement).toBe(toggle.element)
      expect((await press('Tab', { shiftKey })).defaultPrevented).toBe(false)
      // happy-dom は Tab の既定のフォーカス移動を行わないため、移動先へフォーカスを移す。
      outside.focus()
      await flushPromises()
      expect(toggle.attributes('aria-expanded')).toBe('false')
      expect(isListShown(wrapper)).toBe(false)

      items.value = ITEMS
      await flushPromises()
      expect(isListShown(wrapper)).toBe(false)
      expect(document.activeElement).toBe(outside)
    } finally {
      outside.remove()
    }
  })

  it('スロットの close で閉じると、ボタンに focus が戻る', async () => {
    const wrapper = mountMenu()
    const toggle = toggleOf(wrapper)
    await click(toggle)

    const option = clickableByName(wrapper, '2つ目')
    ;(option.element as HTMLElement).focus()
    await click(option)

    expect(isListShown(wrapper)).toBe(false)
    expect(document.activeElement).toBe(toggle.element)
  })

  it('スロットの close に focus を戻さない指定をすると、閉じても focus はボタンへ戻らない', async () => {
    const wrapper = mountMenu({ items: [{ name: '1つ目' }, { name: '戻さない項目', isFocusKept: true }] })
    const toggle = toggleOf(wrapper)
    await click(toggle)

    const option = clickableByName(wrapper, '戻さない項目')
    ;(option.element as HTMLElement).focus()
    await click(option)

    expect(isListShown(wrapper)).toBe(false)
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).not.toBe(toggle.element)
  })

  it('開いているかを親が持つときは、親が閉じると一覧が閉じ、ボタンを押すと開くことを親へ知らせる', async () => {
    const wrapper = mountMenu({ props: { isOpen: true } })
    await flushPromises()
    const toggle = toggleOf(wrapper)
    expect(isListShown(wrapper)).toBe(true)
    expect(toggle.attributes('aria-expanded')).toBe('true')

    await wrapper.setProps({ isOpen: false })
    await flushPromises()
    expect(isListShown(wrapper)).toBe(false)
    expect(toggle.attributes('aria-expanded')).toBe('false')

    await click(toggle)
    expect(wrapper.emitted('update:isOpen')).toEqual([[true]])
  })
})

describe('使う側ごとの設定', () => {
  const listClasses = (wrapper: Mounted): string[] => wrapper.get('[role="menu"]').classes()

  it('既定では、ボタンに印（▾）と toggle の class が付き、一覧は名前を持たない', async () => {
    const wrapper = mountMenu()
    const toggle = toggleOf(wrapper)

    expect(toggle.classes()).toEqual(expect.arrayContaining(['b', 'toggle']))
    expect(toggle.find('.dropdown-mark').exists()).toBe(true)
    await click(toggle)
    expect(wrapper.get('[role="menu"]').attributes('aria-label')).toBeUndefined()
  })

  it('印を付けない指定では、ボタンは b の class だけで、印も出さない', () => {
    const wrapper = mountMenu({ props: { toggleText: '＋', hasMark: false }, attrs: { 'aria-label': '表示：すべて' } })
    const toggle = toggleOf(wrapper)

    expect(toggle.classes()).toEqual(['b'])
    expect(toggle.find('.dropdown-mark').exists()).toBe(false)
    expect(compact(toggle.text())).toBe('＋')
  })

  it('一覧の名前を渡すと、一覧の aria-label になる', async () => {
    const wrapper = mountMenu({ props: { listLabel: '選べる表示' } })

    await click(toggleOf(wrapper))

    expect(wrapper.get('[role="menu"]').attributes('aria-label')).toBe('選べる表示')
  })

  it('右にそろえる指定と、知らせより上に出す指定は、一覧の class を既定から変える', async () => {
    const plain = mountMenu()
    await click(toggleOf(plain))
    const plainClasses = listClasses(plain)
    expect(plainClasses).toContain('list')
    plain.unmount()

    const right = mountMenu({ props: { align: 'right' } })
    await click(toggleOf(right))
    expect(listClasses(right)).toContain('list')
    expect(listClasses(right)).not.toEqual(plainClasses)
    right.unmount()

    const above = mountMenu({ props: { isAboveNotice: true } })
    await click(toggleOf(above))
    expect(listClasses(above)).toContain('list')
    expect(listClasses(above)).not.toEqual(plainClasses)
  })

  it('使う側が付けた属性（読み上げ名・押せない状態・aria-haspopup）は、外枠ではなくボタンに付く', () => {
    const wrapper = mountMenu({ attrs: { 'aria-haspopup': 'menu', disabled: true } })
    const toggle = toggleOf(wrapper)

    expect(toggle.attributes('aria-haspopup')).toBe('menu')
    expect(toggle.attributes('disabled')).toBeDefined()
    expect(wrapper.attributes('aria-haspopup')).toBeUndefined()
    expect(wrapper.attributes('disabled')).toBeUndefined()

    const named = mountMenu({ props: { toggleText: '＋' }, attrs: { 'aria-label': '表示を追加' } })
    expect(hasClickable(named, '表示を追加')).toBe(true)
    expect(named.attributes('aria-label')).toBeUndefined()
  })

  it('押せないボタンを押しても、一覧は開かない', async () => {
    const wrapper = mountMenu({ attrs: { disabled: true } })

    await click(toggleOf(wrapper))

    expect(isListShown(wrapper)).toBe(false)
  })
})
