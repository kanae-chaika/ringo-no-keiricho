// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import ExportFailure from '../../src/components/ExportFailure.vue'
import { useCsvExport } from '../../src/components/csvExport'
import type { CsvExport } from '../../src/components/csvExport'
import type { LedgerStorage } from '../../src/storage/types'
import { APP_CONTEXT_KEY } from '../../src/stores/appContext'

enableAutoUnmount(afterEach)

const FILE = { name: '架空.csv', rows: [['摘要', '金額'], ['架空の仕訳', '5500']] }
const CSV_TEXT = '摘要,金額\r\n架空の仕訳,5500\r\n'
const FAILURE = '架空の書き込みの失敗'

function mountCsvExport(saveCsv: LedgerStorage['saveCsv']) {
  let csvExport: CsvExport
  const Host = defineComponent({
    setup() {
      csvExport = useCsvExport()
      return () => h(ExportFailure, { kind: 'csv', failure: csvExport.failure.value })
    },
  })
  const wrapper = mount(Host, {
    global: { provide: { [APP_CONTEXT_KEY]: { store: { openedCount: ref(1), saveCsv } } } },
  })
  return { wrapper, exportCsv: () => csvExport.exportCsv(() => FILE) }
}

describe('CSV の書き出し', () => {
  it('保存に失敗すると理由を出し、次に保存できたら消す', async () => {
    const path = '/架空/表.csv'
    const saveCsv = vi.fn<LedgerStorage['saveCsv']>()
      .mockRejectedValueOnce(`一時ファイルを作れません（${path}）: Permission denied (os error 13)`)
      .mockResolvedValueOnce('saved')
    const { wrapper, exportCsv } = mountCsvExport(saveCsv)
    expect(wrapper.find('.export-failed').exists()).toBe(false)

    await exportCsv()
    expect(wrapper.get('.export-failed').text()).toBe('書き出せませんでした')
    expect(wrapper.get('.export-failed').attributes('title')).toBe(`ファイルに書き込む許可がありません。ファイルのアクセス権とロックを確かめてください。 場所: ${path}`)

    await exportCsv()
    expect(wrapper.find('.export-failed').exists()).toBe(false)
    expect(saveCsv.mock.calls).toEqual([[FILE.name, CSV_TEXT], [FILE.name, CSV_TEXT]])
  })

  it('保存を取りやめても札を出さない', async () => {
    const saveCsv = vi.fn<LedgerStorage['saveCsv']>().mockResolvedValue('canceled')
    const { wrapper, exportCsv } = mountCsvExport(saveCsv)

    await exportCsv()

    expect(saveCsv).toHaveBeenCalledExactlyOnceWith(FILE.name, CSV_TEXT)
    expect(wrapper.find('.export-failed').exists()).toBe(false)
  })

  it('保存を待つ間は重ねて書き出さず、失敗したあとには再試行できる', async () => {
    let rejectSave!: (error: Error) => void
    let finishRetry!: () => void
    const saveCsv = vi.fn<LedgerStorage['saveCsv']>()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => {
        rejectSave = reject
      }))
      .mockImplementationOnce(() => new Promise((resolve) => {
        finishRetry = () => resolve('saved')
      }))
    const { wrapper, exportCsv } = mountCsvExport(saveCsv)

    const firstExport = exportCsv()
    const duplicateExport = exportCsv()
    expect(saveCsv).toHaveBeenCalledTimes(1)
    await duplicateExport

    rejectSave(new Error(FAILURE))
    await firstExport
    expect(wrapper.get('.export-failed').text()).toBe('書き出せませんでした')

    const retry = exportCsv()
    await flushPromises()
    expect(wrapper.find('.export-failed').exists()).toBe(false)
    expect(saveCsv).toHaveBeenCalledTimes(2)
    finishRetry()
    await retry
  })
})
