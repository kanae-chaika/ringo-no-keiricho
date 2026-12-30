// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import VoucherGroup from '../../src/components/VoucherGroup.vue'
import VoucherNoButton from '../../src/components/VoucherNoButton.vue'
import { APP_CONTEXT_KEY } from '../../src/stores/appContext'
import type { AppContext } from '../../src/stores/appContext'

enableAutoUnmount(afterEach)

const VOUCHER = { voucherId: 'v_aaaaaaaaaab1', kind: 'transfer' } as const

function mountVoucher() {
  const showVoucher = vi.fn<AppContext['session']['showVoucher']>()
  const group = mount(VoucherGroup, {
    attachTo: document.body,
    props: VOUCHER,
    slots: {
      default: ({ open }: { open: (event?: MouseEvent) => void }) => h(VoucherNoButton, { no: 2, onOpen: open }),
    },
    global: { provide: { [APP_CONTEXT_KEY]: { session: { showVoucher } } } },
  })
  return { group, button: group.get<HTMLElement>('[role="button"]'), showVoucher }
}

describe('伝票の番号から開く操作', () => {
  it.each([
    ['return', 'Enter'],
    ['Space', ' '],
  ])('%s で指定の伝票を1回開く', async (_label, key) => {
    const { button, showVoucher } = mountVoucher()
    button.element.focus()
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })

    button.element.dispatchEvent(event)
    await flushPromises()

    expect(event.defaultPrevented).toBe(true)
    expect(showVoucher).toHaveBeenCalledExactlyOnceWith(VOUCHER)
  })

  it.each([
    ['マウス', 1],
    ['支援技術', 0],
  ] as const)('%sのクリックで指定の伝票を1回開く', async (_label, detail) => {
    const { button, showVoucher } = mountVoucher()

    button.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
    await flushPromises()

    expect(showVoucher).toHaveBeenCalledExactlyOnceWith(VOUCHER)
  })
})
