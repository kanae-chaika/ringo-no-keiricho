// Tauri 用の実装。Rust のコマンド（src-tauri/src/lib.rs）と、ウインドウの API（閉じる要求を受ける）、webview の API（倍率を変える）、
// イベント（アプリの終了の要求・帳簿を開く要求・メニューバーの「表示」の項目・「ファイル」の「履歴をクリア」を受ける）を呼ぶ。
// src/ の中で Tauri の API を import するのは、このファイルだけ（tests/src-boundary.test.ts）。
import { Channel, invoke } from '@tauri-apps/api/core'
import { emit, listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import type { ZoomAction } from '@core/input'
import { withBom } from '@core/io'
import { AppUpdateError } from './types'
import type { AppUpdateCheck, AppUpdateFailureKind, AppUpdater, BookWindowBridge, ImportFilePick, LedgerStorage } from './types'

// 取り込むファイルを読むコマンドが返すバイト列の、先頭の1バイト（src-tauri/src/import_file.rs の encode_import_file と同じ値）
const IMPORT_FILE_CANCELED = 0
const IMPORT_FILE_TOO_LARGE = 1
const IMPORT_FILE_PICKED = 2
// 先頭の1バイトのあとの、名前のバイト数の欄の大きさ
const IMPORT_FILE_NAME_LENGTH_BYTES = 4

// 取り込むファイルを読むコマンドが返したバイト列を、結果の形にする。
//   [0]: 選ばなかった。[1]: 上限を超えた。[2] + 名前の UTF-8 のバイト数（4バイト、リトルエンディアン）+ 名前 + 中身: 読んだ
// 形が合わないときは失敗する（読めた所までを返さない）
function decodeImportFile(response: ArrayBuffer): ImportFilePick {
  const bytes = new Uint8Array(response)
  if (bytes.length === 1 && bytes[0] === IMPORT_FILE_CANCELED) return { type: 'canceled' }
  if (bytes.length === 1 && bytes[0] === IMPORT_FILE_TOO_LARGE) return { type: 'tooLarge' }
  const headerLength = 1 + IMPORT_FILE_NAME_LENGTH_BYTES
  if (bytes.length < headerLength || bytes[0] !== IMPORT_FILE_PICKED) throw new Error('取り込むファイルを読んだ結果の形が合いません')
  const nameLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(1, true)
  if (nameLength > bytes.length - headerLength) throw new Error('取り込むファイルを読んだ結果の、名前の長さが合いません')
  const name = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(headerLength, headerLength + nameLength))
  return { type: 'picked', name, bytes: bytes.subarray(headerLength + nameLength) }
}

// アプリの終了の要求のイベント。payload は要求の番号（src-tauri/src/app_terminate.rs の TERMINATE_REQUESTED_EVENT と同じ名前）
const TERMINATE_REQUESTED_EVENT = 'terminate-requested'
// 終了の要求への返事のコマンド（src-tauri/src/app_terminate.rs の reply_terminate）
const REPLY_TERMINATE_COMMAND = 'reply_terminate'
// OS からの帳簿を開く要求のイベント。中身は持たず、要求は take_opened_year_folders で取り出す（src-tauri/src/lib.rs の YEAR_FOLDER_OPENED_EVENT と同じ名前）
const YEAR_FOLDER_OPENED_EVENT = 'year-folder-opened'
// メニューバーの「表示」の項目を選んだイベント。payload は "in"・"out"・"reset"（src-tauri/src/zoom_menu.rs の ZOOM_REQUESTED_EVENT と同じ名前）
const ZOOM_REQUESTED_EVENT = 'zoom-requested'
// メニューバーの「ファイル」の「履歴をクリア」を選んだイベント。中身は持たない（src-tauri/src/recent_books_menu.rs の CLEAR_RECENT_BOOKS_REQUESTED_EVENT と同じ名前）
const CLEAR_RECENT_BOOKS_REQUESTED_EVENT = 'clear-recent-books-requested'
// メニューバーの「更新を確認…」を選んだイベント。中身は持たない（src-tauri/src/update_menu.rs の UPDATE_CHECK_REQUESTED_EVENT と同じ名前）
const UPDATE_CHECK_REQUESTED_EVENT = 'update-check-requested'

function isZoomAction(value: unknown): value is ZoomAction {
  return value === 'in' || value === 'out' || value === 'reset'
}

export function createTauriStorage(): LedgerStorage {
  // アプリの終了の要求を受ける handler。イベントを受ける口は1つだけ持ち、受けたら全 handler を終えてから返事する。
  // handler が1つも無いときも、待たせずに返事する（返事が無いと、Rust 側の時間切れまで終われない）
  const windows = windowBridge()
  const terminateHandlers = new Set<() => Promise<void>>()
  if (windows.label === 'main') void listen<number>(TERMINATE_REQUESTED_EVENT, async (event) => {
    const results = await Promise.allSettled([...terminateHandlers].map((handler) => handler()))
    const failures = results.filter((result) => result.status === 'rejected')
    for (const failure of failures) console.error('終了の前の保存に失敗したので、終了を取りやめる', failure.reason)
    try {
      await invoke(REPLY_TERMINATE_COMMAND, { requestId: event.payload, canTerminate: failures.length === 0 })
    } catch (error) {
      console.error('終了の要求に返事できない', error)
    }
  }, { target: 'main' }).catch((error: unknown) => console.error('終了の要求を受けられない', error))

  return {
    windows,
    updater: appUpdater(),
    // 窓は Rust が出す。選んだ年度のフォルダだけが、読み書きできる範囲に入る（画面から渡す場所では範囲を広げられない）
    createYearFolder: (defaultName) => invoke<string | null>('create_year_folder', { defaultName }),
    pickYearFolder: () => invoke<string | null>('pick_year_folder'),
    isYearFolderAvailable: (folder) => invoke<boolean>('year_folder_exists', { folder }),
    readText: (folder, path) => invoke<string>('read_text', { folder, path }),
    listDir: async (folder, path) => {
      const entries = await invoke<[string, boolean][]>('list_dir', { folder, path })
      return entries.map(([name, isDirectory]) => ({ name, isDirectory }))
    },
    saveText: (folder, path, text, deviceId) => invoke('save_text', { folder, path, text, deviceId }),
    removeFile: (folder, path) => invoke('remove_file', { folder, path }),
    removeYearFolder: (folder) => invoke('remove_year_folder', { folder }),
    // 窓を出すのも書くのも Rust。画面からは場所を渡せない
    saveCsv: async (defaultName, text) => {
      const isSaved = await invoke<boolean>('save_csv', { defaultName, text: withBom(text) })
      return isSaved ? 'saved' : 'canceled'
    },
    // 窓を出すのも読むのも Rust。画面からは場所を渡せない。中身は、JSON にせずバイト列のまま受け取る
    pickImportFile: async () => {
      const response: unknown = await invoke('pick_import_file')
      if (!(response instanceof ArrayBuffer)) throw new Error('取り込むファイルを読んだ結果が、バイト列ではありません')
      return decodeImportFile(response)
    },
    savePdf: async (defaultName, orientation) => {
      const isSaved = await invoke<boolean>('save_pdf', { defaultName, orientation })
      return isSaved ? 'saved' : 'canceled'
    },
    // 印刷の窓を出すのは Rust（WebView の印刷）
    print: async (orientation) => {
      const isPrinted = await invoke<boolean>('print_page', { orientation })
      return isPrinted ? 'printed' : 'canceled'
    },
    takeOpenRequests: () => invoke<string[]>('take_opened_year_folders'),
    onOpenRequested: (handler) => {
      const unlisten = listen(YEAR_FOLDER_OPENED_EVENT, () => handler())
      unlisten.catch((error: unknown) => console.error('帳簿を開く要求を受けられない', error))
      // 受け始める前に外されても、受け始めたあとで外す
      return () => {
        void unlisten.then((stop) => stop())
      }
    },
    readSettings: () => invoke<string | null>('read_settings'),
    writeSettings: (text) => invoke('write_settings', { text }),
    // Tauri は、受ける口がある間は閉じるのを止め、handler が終わったあとにウインドウを破棄する（core:window:allow-destroy が要る）。
    // handler が false を返したときは、preventDefault で破棄させない。
    // handler が失敗したときは、理由を出してから閉じる（閉じられないウインドウにしない）
    onCloseRequested: (handler) => {
      const unlisten = getCurrentWindow().onCloseRequested(async (event) => {
        try {
          if (!(await handler())) event.preventDefault()
        } catch (error) {
          console.error('閉じる前の保存に失敗した', error)
        }
      })
      // 受け始める前に外されても、受け始めたあとで外す
      return () => {
        void unlisten.then((stop) => stop())
      }
    },
    // Rust（src-tauri/src/app_terminate.rs）は、返事（reply_terminate）が来るまで終了を待つ。返事が無ければ、時間切れで終わる
    onTerminateRequested: (handler) => {
      terminateHandlers.add(handler)
      return () => {
        terminateHandlers.delete(handler)
      }
    },
    // 倍率を変えるには core:webview:allow-set-webview-zoom が要る（src-tauri/capabilities/default.json）
    setZoom: (factor) => getCurrentWebview().setZoom(factor),
    onZoomRequested: (handler) => {
      const unlisten = listen<unknown>(ZOOM_REQUESTED_EVENT, (event) => {
        if (!isZoomAction(event.payload)) {
          console.error('表示の大きさの要求が読めない', event.payload)
          return
        }
        handler(event.payload)
      })
      unlisten.catch((error: unknown) => console.error('表示の大きさの要求を受けられない', error))
      // 受け始める前に外されても、受け始めたあとで外す
      return () => {
        void unlisten.then((stop) => stop())
      }
    },
    onClearRecentBooksRequested: (handler) => {
      const unlisten = listen(CLEAR_RECENT_BOOKS_REQUESTED_EVENT, () => handler())
      unlisten.catch((error: unknown) => console.error('履歴をクリアする要求を受けられない', error))
      // 受け始める前に外されても、受け始めたあとで外す
      return () => {
        void unlisten.then((stop) => stop())
      }
    },
  }
}

// 更新のコマンド（src-tauri/src/app_update.rs）は、失敗の種類と内容（UpdateFailure）を返す
async function invokeUpdate<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args)
  } catch (error) {
    if (typeof error !== 'object' || error === null || !('kind' in error) || !('detail' in error)) throw error
    throw new AppUpdateError(error.kind as AppUpdateFailureKind, String(error.detail))
  }
}

function appUpdater(): AppUpdater {
  return {
    check: () => invokeUpdate<AppUpdateCheck>('check_update'),
    download: (onProgress) => invokeUpdate('download_update', { onProgress: new Channel<number>(onProgress) }),
    cancelDownload: () => invokeUpdate('cancel_update_download'),
    install: () => invokeUpdate('install_update'),
    restart: () => invokeUpdate('restart_app'),
    onCheckRequested: (handler) => {
      const unlisten = listen(UPDATE_CHECK_REQUESTED_EVENT, () => handler())
      unlisten.catch((error: unknown) => console.error('更新を確かめる要求を受けられない', error))
      // 受け始める前に外されても、受け始めたあとで外す
      return () => {
        void unlisten.then((stop) => stop())
      }
    },
  }
}

const MESSAGE = 'book-message'

function windowBridge(): BookWindowBridge {
  const current = getCurrentWindow()
  return {
    label: current.label,
    openWindow: (key, request, isMoving) => invoke('open_book_window', { key, request, isMoving }),
    completeTransfer: error => invoke('complete_book_transfer', { error }),
    takeRequest: () => invoke('take_book_window_request'),
    setPlaces: key => invoke('set_book_window_places', { key }),
    listPlaces: async () => {
      const places = await invoke<[string, string, boolean, boolean][]>('list_book_window_places')
      return places.map(([label, key, isWindow, isReady]) => {
        const [folder, fileName] = JSON.parse(key)
        return { label, folder, fileName, isReady, kind: isWindow ? 'window' : 'split' }
      })
    },
    onPlacesChanged: refresh => listen('book-places-changed', refresh),
    post: message => emit(MESSAGE, message),
    onMessage: receive => listen<string>(MESSAGE, event => receive(event.payload)),
    closeOthers: () => invoke('close_book_windows'),
    closeSelf: () => current.destroy(),
  }
}
