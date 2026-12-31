// ファイルの読み書き・保存の窓と開く窓・ウインドウを閉じる要求とアプリの終了の要求・OS からの帳簿を開く要求を受ける口・
// 表示の大きさ（webview の倍率を変える・メニューバーの「表示」の項目を受ける）のインターフェース。
// 画面と store はこれだけを使う（Tauri 用とブラウザ用の実装がある）。
// 読み書きは、年度のフォルダの場所（folder）と、そこからの相対パス（path。区切りは `/`）で指す。
// 読み書きできるのは、窓で選んだ（または OS から開く要求が来た）年度のフォルダの中だけ。外は指せない。
// 例外は2つだけ: 保存の窓で選んだ CSV・PDF のファイル1つへの書き込み（saveCsv・savePdf）と、
// 開く窓で選んだ、取り込むファイル1つの読み取り（pickImportFile。上限は 64MiB。要件定義.md 12章）。
import type { ZoomAction } from '@core/input'

// Tauri のフォルダ登録検査（src-tauri/src/paths.rs）とメモリ実装が返す拒否理由。
export const UNREGISTERED_BOOK = 'この帳簿を選んだ記録がありません。'

export type DirEntry = {
  name: string
  isDirectory: boolean
}

// CSV の書き出しの結果。canceled は、窓で選ばなかったとき（失敗ではない）
export type CsvSaveResult = 'saved' | 'canceled'

// 印刷・PDF の用紙（A4）の向き
export type PaperOrientation = 'portrait' | 'landscape'

// PDF の保存の結果。canceled は、保存の窓で選ばなかったとき（失敗ではない）
export type PdfSaveResult = 'saved' | 'canceled'

// 開く窓で選んだ、取り込むファイル。picked は、名前（場所は含まない）と中身。canceled は、窓で選ばなかったとき（失敗ではない）。
// tooLarge は、上限（core/io の MAX_IMPORT_BYTES）を超えるので、読まなかったとき
export type ImportFilePick = { type: 'picked'; name: string; bytes: Uint8Array } | { type: 'canceled' } | { type: 'tooLarge' }

// 印刷の結果。canceled は、印刷の窓で取りやめたとき（失敗ではない）
export type PrintResult = 'printed' | 'canceled'

// アプリの更新（src-tauri/src/app_update.rs）。newVersion は、新しいバージョンが無ければ null
export type AppUpdateCheck = { currentVersion: string; newVersion: string | null }
export type AppUpdateFailureKind = 'network' | 'notInstalled' | 'permission' | 'notRestored' | 'other'
// 失敗したときは、AppUpdateError を投げる
export class AppUpdateError extends Error {
  constructor(readonly kind: AppUpdateFailureKind, detail: string) {
    super(detail)
  }
}
export interface AppUpdater {
  check(): Promise<AppUpdateCheck>
  // 落とすだけで、まだ入れ替えない。onProgress は進み具合（%）
  download(onProgress: (percent: number) => void): Promise<void>
  // 落としている途中なら止め、落としたものを捨てる
  cancelDownload(): Promise<void>
  // 落としたものに入れ替える。開き直すまでは、前のバージョンのまま動く
  install(): Promise<void>
  // アプリを開き直す。閉じる要求・終了の要求は来ないので、保存を終えてから呼ぶ
  restart(): Promise<void>
  // メニューバーの「更新を確認…」を選んだことを受ける。戻り値を呼ぶと、受けるのをやめる
  onCheckRequested(handler: () => void): () => void
}

export interface LedgerStorage {
  windows?: BookWindowBridge
  // ブラウザ用には無い
  updater?: AppUpdater
  // 保存の窓で置く場所と名前を選ばせ（名前の初めの値は defaultName）、空の年度のフォルダを作って場所を返す。
  // 名前に拡張子 .keiricho が無ければ付ける。選ばなかったときは null。
  // 同じ名前の年度のフォルダが既にあれば、作らずに失敗する（窓で「置き換える」を選んでも上書きしない）
  createYearFolder(defaultName: string): Promise<string | null>
  // 開く窓で年度のフォルダを選ばせ、その場所を返す。選ばなかったときは null
  pickYearFolder(): Promise<string | null>
  // 帳簿がその場所にあって読めれば true、不在なら false。場所を確認できないときは理由を返して失敗する。
  isYearFolderAvailable(folder: string): Promise<boolean>
  readText(folder: string, path: string): Promise<string>
  // 年度のフォルダの直下の一覧（ファイルと、中のフォルダ）。path（中のフォルダの相対パス）を渡すと、そのフォルダの直下の一覧。
  // 無い中のフォルダは、空の一覧（作らない）
  listDir(folder: string, path?: string): Promise<DirEntry[]>
  // 同じフォルダの一時ファイル（`<ファイル名>.tmp-<端末の ID>`）に書く → fsync → rename（保存形式.md 6章）。
  // 中のフォルダ（backups/<名前>/ など）を指すときは、無いフォルダを作ってから書く
  saveText(folder: string, path: string, text: string, deviceId: string): Promise<void>
  // ファイルを1つ消す（作りかけの帳簿の片づけ）。ないときは失敗する
  removeFile(folder: string, path: string): Promise<void>
  // 空の年度のフォルダを消し、読み書きできる範囲からも外す（作りかけの帳簿の片づけ）。中にファイル・フォルダがあるときは失敗する（中身ごとは消さない）
  removeYearFolder(folder: string): Promise<void>
  // 保存の窓で場所と名前を選ばせ（名前の初めの値は defaultName）、先頭に BOM を付けた中身を書く。選んだ場所は覚えない。
  // ブラウザ用では、窓の代わりにダウンロードする。書けなかったときは失敗する
  saveCsv(defaultName: string, text: string): Promise<CsvSaveResult>
  // 開く窓でファイルを1つ選ばせ、その中身を読む（データの取り込み）。読むだけで、書かない。選んだ場所は覚えない。
  // 上限を超えるファイルは読まない。ブラウザ用では、窓の代わりにブラウザのファイルの選択を出す。読めなかったときは失敗する
  pickImportFile(): Promise<ImportFilePick>
  // 保存の窓で場所と名前を選ばせ（名前の初めの値は defaultName）、いま出している画面の紙（印刷用の CSS で出すもの）を A4 の PDF に書く。
  // 選んだ場所は覚えない。ブラウザ用では、窓の代わりにブラウザの印刷を開く。書けなかったときは失敗する
  savePdf(defaultName: string, orientation: PaperOrientation): Promise<PdfSaveResult>
  // 印刷の窓を出して、いま出している画面の紙を A4 で印刷する。ブラウザ用では、ブラウザの印刷を開く。印刷できなかったときは失敗する
  print(orientation: PaperOrientation): Promise<PrintResult>
  // OS から開く要求が来た（Finder でダブルクリックした）年度のフォルダを取り出す。取り出すと空になる。ブラウザ用では、いつも空
  takeOpenRequests(): Promise<string[]>
  // OS から開く要求が来たことを受ける（要求は takeOpenRequests で取り出す）。ブラウザ用では受けない。戻り値を呼ぶと、受けるのをやめる
  onOpenRequested(handler: () => void): () => void
  // アプリの設定（年度のフォルダの外に持つ）。まだないときは null
  readSettings(): Promise<string | null>
  writeSettings(text: string): Promise<void>
  // ウインドウを閉じる要求（ブラウザ用では、ページを離れる前）を受ける。handler が終わってから、返した値が true なら閉じ、false なら閉じない
  // （ブラウザ用は待てないので、呼ぶだけ）。handler が失敗したときは閉じる（閉じられないウインドウにしない）。戻り値を呼ぶと、受けるのをやめる
  onCloseRequested(handler: () => Promise<boolean>): () => void
  // アプリの終了の要求（macOS の Dock の「終了」・ログアウト・再起動など）を受ける。handler が終わってから終わる。
  // handler が失敗したら、終了を取りやめる（保存できていない変更を失わないため）。ブラウザ用では受けない。戻り値を呼ぶと、受けるのをやめる
  onTerminateRequested(handler: () => Promise<void>): () => void
  // 画面全体（webview）の倍率を変える。CSS は変えない（印刷の大きさを変えないため）。ブラウザ用では、倍率を受け取る関数を渡したときだけ呼ぶ
  setZoom(factor: number): Promise<void>
  // メニューバーの「表示」の項目（拡大・縮小・100%に戻す）を選んだことを受ける。ブラウザ用では受けない。戻り値を呼ぶと、受けるのをやめる
  onZoomRequested(handler: (action: ZoomAction) => void): () => void
  // メニューバーの「ファイル」の「履歴をクリア」を選んだことを受ける。ブラウザ用では受けない（メニューバーが無い）。戻り値を呼ぶと、受けるのをやめる
  onClearRecentBooksRequested(handler: () => void): () => void
}

export type WindowPlace = { isReady: boolean; label: string; folder: string; fileName: string; kind: 'split' | 'window' }
export interface BookWindowBridge {
  label: string
  openWindow(key: string, request: string, isMoving: boolean): Promise<boolean>
  completeTransfer(error: string | null): Promise<void>
  takeRequest(): Promise<string | null>
  setPlaces(key: string | null): Promise<boolean>
  listPlaces(): Promise<WindowPlace[]>
  onPlacesChanged(refresh: () => void): Promise<() => void>
  post(message: string): Promise<void>
  onMessage(receive: (message: string) => void): Promise<() => void>
  closeOthers(): Promise<void>
  closeSelf(): Promise<void>
}
