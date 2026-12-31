// ブラウザ用の実装（Tauri の外で yarn dev を開いたとき・テスト）。年度のフォルダとファイル、アプリの設定をメモリに持つ。
// 読み書きの決まり（窓で作った年度のフォルダの外を断る、拡張子を付ける、同じ名前の年度のフォルダを作らない、端末の ID の形）は Tauri 用と同じにする。
// 年度のフォルダの中のフォルダ（backups/<名前>/ など）は、ファイルの相対パスの中にだけある（書くときに要るフォルダを作るのと同じ）。
import { MAX_IMPORT_BYTES, withBom } from '@core/io'
import { UNREGISTERED_BOOK } from './types'
import type { CsvSaveResult, DirEntry, ImportFilePick, LedgerStorage, PaperOrientation, PdfSaveResult, PrintResult } from './types'

// 窓の代わり。保存の窓の代わりは、名前の初めの値を受け取って年度のフォルダの場所を返し、開く窓の代わりは場所を返す。選ばなかったときは null。
// CSV の保存の窓の代わりは、名前の初めの値と、書き出す中身（BOM を付けたあと）を受け取る。
// PDF の保存の窓の代わりは名前の初めの値と用紙の向きを、印刷の窓の代わりは用紙の向きを受け取る。
// 取り込むファイルを選ぶ窓の代わりは、選んだファイルの名前と中身を返す。
// setZoomFactor は、webview の倍率の代わりに、setZoom に渡した倍率を受け取る（テストで確かめるため）
export type MemoryStorageOptions = {
  chooseNewYearFolder?: (defaultName: string) => Promise<string | null>
  chooseYearFolder?: () => Promise<string | null>
  saveCsvFile?: (name: string, text: string) => Promise<CsvSaveResult>
  chooseImportFile?: () => Promise<ImportFilePick>
  savePdfFile?: (name: string, orientation: PaperOrientation) => Promise<PdfSaveResult>
  printPaper?: (orientation: PaperOrientation) => Promise<PrintResult>
  setZoomFactor?: (factor: number) => Promise<void>
}

// 保存の窓の代わりを渡さないとき（yarn dev）に、年度のフォルダを置く場所
const MEMORY_BOOKS_DIR = '/memory'
const YEAR_FOLDER_EXTENSION = '.keiricho'
const DEVICE_ID_PATTERN = /^[A-Za-z0-9_]+$/

// 拡張子が .keiricho（大文字・小文字は問わない）でなければ付ける（src-tauri/src/paths.rs の with_keiricho_extension と同じ決まり）
function withKeirichoExtension(folder: string): string {
  const name = folder.slice(folder.lastIndexOf('/') + 1)
  const hasExtension = name.length > YEAR_FOLDER_EXTENSION.length && name.toLowerCase().endsWith(YEAR_FOLDER_EXTENSION)
  return hasExtension ? folder : `${folder}${YEAR_FOLDER_EXTENSION}`
}

// 年度のフォルダの中のファイルを指す相対パス（区切りは `/`）か調べて返す。
// 区切りで分けたどの部分も、空・`.`・`..` でなく、`\` を含まないこと（絶対パス・末尾の `/`・外を指すものは断る）。
function relativePathOf(path: string): string {
  const isInside = path.split('/').every((part) => part !== '' && part !== '.' && part !== '..' && !part.includes('\\'))
  if (!isInside) throw new Error(`帳簿の中のファイルを指していません: ${path}`)
  return path
}

// 相対パスの先頭の部分（直下のファイルかフォルダの名前）
function topNameOf(path: string): string {
  const index = path.indexOf('/')
  return index === -1 ? path : path.slice(0, index)
}

// yarn dev では、開く窓の代わりに、場所を入れてもらう
async function promptYearFolder(): Promise<string | null> {
  if (typeof window === 'undefined' || typeof window.prompt !== 'function') return null
  const answer = window.prompt('開く帳簿の場所')
  return answer === null || answer.trim() === '' ? null : answer.trim()
}

// yarn dev では、CSV の保存の窓の代わりに、ダウンロードする
async function downloadCsv(name: string, text: string): Promise<CsvSaveResult> {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv' }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  URL.revokeObjectURL(url)
  return 'saved'
}

// yarn dev では、取り込むファイルを選ぶ窓の代わりに、ブラウザのファイルの選択を出す。上限を超えるファイルは、中身を読まない
function chooseFileInBrowser(): Promise<ImportFilePick> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.addEventListener('cancel', () => resolve({ type: 'canceled' }))
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (file === undefined) return resolve({ type: 'canceled' })
      if (file.size > MAX_IMPORT_BYTES) return resolve({ type: 'tooLarge' })
      file.arrayBuffer().then((buffer) => resolve({ type: 'picked', name: file.name, bytes: new Uint8Array(buffer) }), reject)
    })
    input.click()
  })
}

// yarn dev では、PDF の保存の窓と印刷の窓の代わりに、ブラウザの印刷を開く（PDF はブラウザの印刷の窓から保存できる）
async function printInBrowser(): Promise<void> {
  window.print()
}

export function createMemoryStorage(options: MemoryStorageOptions = {}): LedgerStorage {
  const chooseNewYearFolder = options.chooseNewYearFolder ?? (async (defaultName: string) => `${MEMORY_BOOKS_DIR}/${defaultName}`)
  const chooseYearFolder = options.chooseYearFolder ?? promptYearFolder
  const saveCsvFile = options.saveCsvFile ?? downloadCsv
  const chooseImportFile = options.chooseImportFile ?? chooseFileInBrowser
  const savePdfFile = options.savePdfFile ?? (async () => (await printInBrowser(), 'saved' as const))
  const printPaper = options.printPaper ?? (async () => (await printInBrowser(), 'printed' as const))
  const { setZoomFactor } = options
  // キーは年度のフォルダの場所。中身は、ファイルの相対パスと中身
  const yearFolders = new Map<string, Map<string, string>>()
  let settings: string | null = null

  function filesOf(folder: string): Map<string, string> {
    const files = yearFolders.get(folder)
    if (files === undefined) throw new Error(`${UNREGISTERED_BOOK}: ${folder}`)
    return files
  }

  return {
    async createYearFolder(defaultName) {
      const chosen = await chooseNewYearFolder(defaultName)
      if (chosen === null) return null
      const folder = withKeirichoExtension(chosen)
      if (yearFolders.has(folder)) throw new Error(`同じ名前の帳簿（${folder}）が既にあるので、作りませんでした`)
      yearFolders.set(folder, new Map())
      return folder
    },
    pickYearFolder: () => chooseYearFolder(),
    async isYearFolderAvailable(folder) {
      return yearFolders.has(folder)
    },
    async readText(folder, path) {
      const text = filesOf(folder).get(relativePathOf(path))
      if (text === undefined) throw new Error(`ファイルがありません: ${path}`)
      return text
    },
    // 直下（path を渡したときは、その中のフォルダの直下）のファイルと、中のファイルがあるフォルダ
    async listDir(folder, path) {
      const prefix = path === undefined ? '' : `${relativePathOf(path)}/`
      const entries = new Map<string, DirEntry>()
      for (const filePath of filesOf(folder).keys()) {
        if (!filePath.startsWith(prefix)) continue
        const rest = filePath.slice(prefix.length)
        const name = topNameOf(rest)
        entries.set(name, { name, isDirectory: name !== rest })
      }
      return [...entries.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    },
    async saveText(folder, path, text, deviceId) {
      const files = filesOf(folder)
      const relative = relativePathOf(path)
      if (!DEVICE_ID_PATTERN.test(deviceId)) throw new Error(`端末の ID の形が正しくありません: ${deviceId}`)
      // ファイルとフォルダに同じ名前は使えない（Tauri 用と同じく失敗させる）
      const parts = relative.split('/')
      for (let count = 1; count < parts.length; count++) {
        const parent = parts.slice(0, count).join('/')
        if (files.has(parent)) throw new Error(`フォルダを作る場所にファイルがあります: ${parent}`)
      }
      if ([...files.keys()].some((existing) => existing.startsWith(`${relative}/`))) throw new Error(`ファイルを書く場所にフォルダがあります: ${relative}`)
      // メモリでは1回の代入で差し替わり、途中の状態は外から見えない（一時ファイルは要らない）
      files.set(relative, text)
    },
    async removeFile(folder, path) {
      const files = filesOf(folder)
      const relative = relativePathOf(path)
      if (!files.has(relative)) throw new Error(`ファイルがありません: ${path}`)
      files.delete(relative)
    },
    async removeYearFolder(folder) {
      if (filesOf(folder).size > 0) throw new Error(`帳簿の中が空ではありません: ${folder}`)
      yearFolders.delete(folder)
    },
    saveCsv: (defaultName, text) => saveCsvFile(defaultName, withBom(text)),
    // 窓の代わりが返した中身も、上限を超えていれば渡さない（Tauri 用と同じ決まり）
    async pickImportFile() {
      const picked = await chooseImportFile()
      return picked.type === 'picked' && picked.bytes.length > MAX_IMPORT_BYTES ? { type: 'tooLarge' } : picked
    },
    savePdf: (defaultName, orientation) => savePdfFile(defaultName, orientation),
    print: (orientation) => printPaper(orientation),
    async takeOpenRequests() {
      return []
    },
    // ブラウザには、OS からの帳簿を開く要求が無い。受けない
    onOpenRequested() {
      return () => {}
    },
    async readSettings() {
      return settings
    },
    async writeSettings(text) {
      settings = text
    },
    // ブラウザは、ページを離れるのを待たせられない。handler を呼ぶだけで、終わるのは待たない
    onCloseRequested(handler) {
      const onBeforeUnload = (): void => {
        void handler()
      }
      window.addEventListener('beforeunload', onBeforeUnload)
      return () => window.removeEventListener('beforeunload', onBeforeUnload)
    },
    // ブラウザには、アプリの終了の要求が無い（ページを離れるときは onCloseRequested の beforeunload で受ける）。受けない
    onTerminateRequested() {
      return () => {}
    },
    // ブラウザには webview の倍率が無い。CSS では拡大しない（印刷の大きさを変えないため）ので、受け取る関数が無ければ何もしない
    async setZoom(factor) {
      if (setZoomFactor !== undefined) await setZoomFactor(factor)
    },
    // ブラウザには、メニューバーの「表示」が無い。受けない
    onZoomRequested() {
      return () => {}
    },
    // ブラウザには、メニューバーの「ファイル」が無い。受けない
    onClearRecentBooksRequested() {
      return () => {}
    },
  }
}
