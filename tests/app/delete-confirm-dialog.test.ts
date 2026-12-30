// @vitest-environment happy-dom
import { enableAutoUnmount, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import ConfirmDialog from '../../src/components/ConfirmDialog.vue'
import { press } from './cashbookInput'
import { focusCancelButton, focusedButtonName, requireDeleteDialog } from './deleteConfirm'
import { openNoticeDialog } from './procedures'

enableAutoUnmount(afterEach)

function mountDeleteConfirm() {
  const confirm = vi.fn()
  const cancel = vi.fn()
  const onPageKeydown = vi.fn()
  const Host = defineComponent({
    setup() {
      const isOpen = ref(true)
      return () => isOpen.value
        ? h(ConfirmDialog, {
            action: 'delete',
            title: 'この行を削除しますか？',
            onConfirm: () => {
              confirm()
              isOpen.value = false
            },
            onCancel: () => {
              cancel()
              isOpen.value = false
            },
          })
        : null
    },
  })
  window.addEventListener('keydown', onPageKeydown)
  onTestFinished(() => window.removeEventListener('keydown', onPageKeydown))
  mount(Host, { attachTo: document.body })
  return { confirm, cancel, onPageKeydown }
}

describe('削除の確認の窓', () => {
  it('開いたときは「削除」にフォーカスがあり、return で実行して閉じる', async () => {
    const { confirm, cancel } = mountDeleteConfirm()
    expect(focusedButtonName()).toBe('削除')

    const event = await press('Enter')

    expect(event.defaultPrevented).toBe(true)
    expect(confirm).toHaveBeenCalledExactlyOnceWith()
    expect(cancel).not.toHaveBeenCalled()
    expect(openNoticeDialog()).toBeNull()
  })

  it.each([
    ['「やめる」で return', 'Enter', true],
    ['esc', 'Escape', false],
  ] as const)('%s で取りやめて閉じる', async (_label, key, focusCancel) => {
    const { confirm, cancel } = mountDeleteConfirm()
    if (focusCancel) {
      focusCancelButton()
      expect(focusedButtonName()).toBe('やめる')
    }

    const event = await press(key)

    expect(event.defaultPrevented).toBe(true)
    expect(cancel).toHaveBeenCalledExactlyOnceWith()
    expect(confirm).not.toHaveBeenCalled()
    expect(openNoticeDialog()).toBeNull()
  })

  it('return を押し続けても、実行せず窓を開いたままにする', async () => {
    const { confirm, cancel } = mountDeleteConfirm()

    const event = await press('Enter', { repeat: true })

    expect(event.defaultPrevented).toBe(true)
    expect(confirm).not.toHaveBeenCalled()
    expect(cancel).not.toHaveBeenCalled()
    requireDeleteDialog()
  })

  it('command + Z を後ろの画面へ伝えず、窓を開いたままにする', async () => {
    const { confirm, cancel, onPageKeydown } = mountDeleteConfirm()

    await press('z', { metaKey: true })

    expect(onPageKeydown).not.toHaveBeenCalled()
    expect(confirm).not.toHaveBeenCalled()
    expect(cancel).not.toHaveBeenCalled()
    requireDeleteDialog()
  })
})
