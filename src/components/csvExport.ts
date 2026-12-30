// CSV の書き出し（要件定義.md 5.6「CSV の書き出し」）。仕訳日記帳・総勘定元帳・訂正・削除の履歴で、同じ形・同じ保存・同じ失敗の知らせにする。
// 形は CRLF 区切りで、BOM は付けずに保存先へ渡す（BOM は保存先が1つ付ける）。取りやめたときは何も出さない。
// 書き出せなかったときだけ、その理由を failure に入れる（ExportFailure で札に出す）。
// isPreviousBookFailureHidden を付けた画面（総勘定元帳）は、書き出している間に帳簿を開き直したとき・切り替えたときに、前の帳簿の書き出しの失敗を出さない。
import { ref, watch } from 'vue'
import type { Ref } from 'vue'
import { buildCsv } from '@core/io'
import { useAppContext } from '../stores/appContext'
import { describeOutputFailure } from '../stores/errorText'

export type CsvFile = {
  name: string
  rows: string[][]
}

export type CsvExport = {
  // 書き出せなかったときの理由。書き出せなかったときだけ null でない
  failure: Readonly<Ref<string | null>>
  // 渡した関数で、そのときの表示の名前と行を作って書き出す（行を作るときの失敗も、書き出せなかったことにする）。
  // 書き出している間にもう一度呼んだときは、何もしない（保存の窓を2つ出さず、前の失敗の札も消さない）
  exportCsv: (build: () => CsvFile) => Promise<void>
}

export type CsvExportOptions = {
  // 書き出している間に帳簿を開き直したとき・切り替えたときに、前の帳簿の書き出しの失敗を出さないか
  isPreviousBookFailureHidden?: boolean
}

export function useCsvExport({ isPreviousBookFailureHidden = false }: CsvExportOptions = {}): CsvExport {
  const { store } = useAppContext()
  const failure = ref<string | null>(null)
  let isExporting = false

  async function exportCsv(build: () => CsvFile): Promise<void> {
    if (isExporting) return
    isExporting = true
    failure.value = null
    const openedCount = store.openedCount.value
    try {
      const { name, rows } = build()
      await store.saveCsv(name, buildCsv(rows, { lineBreak: '\r\n', hasBom: false }))
    } catch (error) {
      if (isPreviousBookFailureHidden && store.openedCount.value !== openedCount) return
      failure.value = describeOutputFailure(error, 'csv')
    } finally {
      isExporting = false
    }
  }

  // 帳簿を開き直したとき・別の帳簿に切り替えたときは、前の帳簿の札を残さない
  watch(
    store.openedCount,
    () => {
      failure.value = null
    },
    { flush: 'sync' },
  )

  return { failure, exportCsv }
}
