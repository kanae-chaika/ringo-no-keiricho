// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { compileStyle, parse } from 'vue/compiler-sfc'
import BookTable from '../../src/components/BookTable.vue'
import StickyTable from '../../src/components/StickyTable.vue'
import stickyTableSource from '../../src/components/StickyTable.vue?raw'

enableAutoUnmount(afterEach)
afterEach(() => vi.restoreAllMocks())

describe('表の固定見出し', () => {
  it('表の外枠はスクロールせず、見出しの入れ物は上に残り、行の入れ物は横にスクロールする', () => {
    const wrapper = mount(StickyTable, { attachTo: document.body })
    const heading = wrapper.get('.sticky-table-heading').element
    const id = heading.getAttributeNames().find((name) => name.startsWith('data-v-'))
    if (id === undefined) throw new Error('固定見出しのスタイルが無い')
    const style = document.createElement('style')
    const { descriptor } = parse(stickyTableSource)
    style.textContent = descriptor.styles.map(({ content }) => compileStyle({ source: content, filename: 'StickyTable.vue', id, scoped: true }).code).join('\n')
    document.head.appendChild(style)
    try {
      const tableOverflow = getComputedStyle(wrapper.element).overflowX
      expect(['', 'visible']).toContain(tableOverflow)
      expect(getComputedStyle(wrapper.get('.sticky-table-top').element).position).toBe('sticky')
      expect(wrapper.get('.sticky-table-top').element.contains(heading)).toBe(true)
      expect(getComputedStyle(heading).overflow).toBe('hidden')
      expect(getComputedStyle(wrapper.get('.sticky-table-body').element).overflowX).toBe('auto')
    } finally {
      style.remove()
    }
  })

  it('行の横スクロールに見出しを合わせ、先頭へ戻したときも同じ位置にする', async () => {
    const wrapper = mount(BookTable, {
      props: { columns: [{ label: '勘定科目', width: '180px', isNumber: false }], hasTableRoles: true },
      slots: { default: '<div role="row" class="r book-row"><div role="cell">現金</div></div>' },
    })
    const heading = wrapper.get<HTMLElement>('.sticky-table-heading')
    const body = wrapper.get<HTMLElement>('.sticky-table-body')
    expect(wrapper.get('[role="table"]').element).toBe(wrapper.element)
    expect(heading.get('[role="columnheader"]').text()).toBe('勘定科目')
    expect(body.get('[role="cell"]').text()).toBe('現金')
    vi.spyOn(body.element, 'scrollWidth', 'get').mockReturnValue(480)

    body.element.scrollLeft = 120
    await body.trigger('scroll')
    expect(heading.element.scrollLeft).toBe(120)
    expect(heading.element.style.getPropertyValue('--table-scroll-width')).toBe('480px')
    expect(body.element.style.getPropertyValue('--table-scroll-left')).toBe('120px')

    body.element.scrollLeft = 0
    await body.trigger('scroll')
    expect(heading.element.scrollLeft).toBe(0)
    expect(body.element.style.getPropertyValue('--table-scroll-left')).toBe('0px')
  })

  it('フォーカスした行が見出しに重なるときだけ、横の位置を保って見出しの下までスクロールする', () => {
    const height = 34
    const offsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')?.get
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.matches('.sticky-table-heading') ? height : offsetHeight?.call(this) ?? 0
    })
    const wrapper = mount(StickyTable, {
      attachTo: document.body,
      slots: {
        heading: '<div class="r h"><div>摘要</div></div>',
        default: '<div class="r"><div><input aria-label="摘要" /></div></div>',
      },
    })
    const heading = wrapper.get('.sticky-table-heading').element
    const body = wrapper.get<HTMLElement>('.sticky-table-body').element
    const row = wrapper.get('.sticky-table-body .r').element
    const input = wrapper.get<HTMLInputElement>('input').element
    body.scrollLeft = 120
    const scroll = vi.spyOn(row, 'scrollIntoView').mockImplementation(() => {
      body.scrollLeft = 0
    })
    vi.spyOn(heading, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 40, 200, height))
    const rect = vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 75, 200, height))

    expect(body.style.getPropertyValue('--table-heading-height')).toBe('34px')
    input.focus()
    expect(scroll).not.toHaveBeenCalled()

    input.blur()
    rect.mockReturnValue(new DOMRect(0, 65, 200, height))
    input.focus()
    expect(scroll).toHaveBeenCalledExactlyOnceWith({ block: 'start', inline: 'nearest' })
    expect(body.scrollLeft).toBe(120)

    // マウスで押したときは、押している途中で表が動かないようにする
    input.blur()
    scroll.mockClear()
    input.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    input.focus()
    expect(scroll).not.toHaveBeenCalled()
  })

  it('見出しの上で横にスワイプすると、表が横に動く。縦のスワイプでは動かない', async () => {
    const wrapper = mount(StickyTable, { attachTo: document.body })
    const body = wrapper.get<HTMLElement>('.sticky-table-body').element
    await wrapper.get('.sticky-table-heading').trigger('wheel', { deltaX: 30, deltaY: 2 })
    expect(body.scrollLeft).toBe(30)
    await wrapper.get('.sticky-table-heading').trigger('wheel', { deltaX: 3, deltaY: 40 })
    expect(body.scrollLeft).toBe(30)
  })
})
