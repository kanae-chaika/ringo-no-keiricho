// バックアップ（Issue 旧#54）のテストで使う、保存先の用意と、バックアップのファイルの読み方・置き方。
// 帳簿は架空のもの。保存先はメモリだけを使う。
import type { LedgerStorage } from '../../src/storage/types'
import { createYearsStorage } from './yearsPage'

const DEVICE_ID = 'd_aaaaaaaaaaaa'

// バックアップのファイルに足す backup（保存形式.md 6章の表）
export type BackupInfo = {
  kind: 'auto' | 'manual'
  reason: string | null
  memo: string | null
  keep: boolean
  takenAt: string
  voucherCount: number | null
}

type Json = Record<string, unknown>

// 日時（"2026-12-08T14:02:00+09:00"）から、ファイルの名前に使う "2026-12-08T140200" を作る（保存形式.md 6章の例の形）
export function stampOf(savedAt: string): string {
  return `${savedAt.slice(0, 10)}T${savedAt.slice(11, 13)}${savedAt.slice(14, 16)}${savedAt.slice(17, 19)}`
}

// 元のファイルの名前（2025.json・office.json）のバックアップを置くフォルダ（年度のフォルダの中の相対パス）
export function backupDirOf(fileName: string): string {
  return `backups/${fileName.slice(0, -'.json'.length)}`
}

// 終了の要求と、ウインドウを閉じる要求をテストから送れる、書き込み・削除を覚えるメモリの保存先
export function createBackupStorage() {
  const target = createYearsStorage()
  const terminateHandlers = new Set<() => Promise<void>>()
  const closeHandlers = new Set<() => Promise<boolean>>()
  // isRemoveRejected を真にすると、ファイルの削除を失敗させる
  const failures = { isRemoveRejected: false }
  const storage: LedgerStorage = {
    ...target.storage,
    async removeFile(folder, path) {
      if (failures.isRemoveRejected) throw new Error(`消せない: ${path}`)
      await target.storage.removeFile(folder, path)
    },
    onTerminateRequested(handler) {
      terminateHandlers.add(handler)
      return () => {
        terminateHandlers.delete(handler)
      }
    },
    onCloseRequested(handler) {
      closeHandlers.add(handler)
      return () => {
        closeHandlers.delete(handler)
      }
    },
  }
  // アプリの終了の要求を送り、handler が終わるまで待つ。handler が失敗したら（終了を取りやめたら）失敗する
  async function requestTerminate(): Promise<void> {
    if (terminateHandlers.size === 0) throw new Error('終了の要求を受ける handler が無い')
    for (const handler of [...terminateHandlers]) await handler()
  }
  // ウインドウを閉じる要求を送り、閉じてよいかの答えを返す
  async function requestClose(): Promise<boolean> {
    if (closeHandlers.size !== 1) throw new Error(`閉じる要求を受ける handler が${closeHandlers.size}個ある（1個のはず）`)
    const [handler] = [...closeHandlers]
    return handler()
  }
  return { ...target, storage, failures, requestTerminate, requestClose }
}

// 帳簿を用意する間に取られたバックアップ（作った帳簿を開いたときの、その日の自動の分）を消す。
// 同じ1秒の中で用意するので、残すと、テストが見る名前の番号が、用意の分でずれるため
export async function clearBackups(storage: LedgerStorage, folder: string): Promise<void> {
  for (const dir of await storage.listDir(folder, 'backups')) {
    for (const entry of await storage.listDir(folder, `backups/${dir.name}`)) await storage.removeFile(folder, `backups/${dir.name}/${entry.name}`)
  }
}

// フォルダにあるファイルの名前（名前の順）。無いフォルダは空
export async function fileNamesIn(storage: LedgerStorage, folder: string, dir: string): Promise<string[]> {
  return (await storage.listDir(folder, dir)).filter((entry) => !entry.isDirectory).map((entry) => entry.name)
}

// フォルダにあるファイルの、名前ごとの文字列。前後を比べて、1バイトも変わっていないことを確かめる
export async function fileTextsIn(storage: LedgerStorage, folder: string, dir: string): Promise<Record<string, string>> {
  const texts: Record<string, string> = {}
  for (const name of await fileNamesIn(storage, folder, dir)) texts[name] = await storage.readText(folder, `${dir}/${name}`)
  return texts
}

// バックアップのファイルを、backup と、元の内容（backup を除いたもの）に分けて読む
export async function readBackup(storage: LedgerStorage, folder: string, path: string): Promise<{ backup: BackupInfo; original: Json }> {
  const { backup, ...original } = JSON.parse(await storage.readText(folder, path)) as Json & { backup: BackupInfo }
  return { backup, original }
}

// 帳簿のファイルの、いまディスクにある内容（読んだ JSON のまま）
export async function readJson(storage: LedgerStorage, folder: string, path: string): Promise<Json> {
  return JSON.parse(await storage.readText(folder, path)) as Json
}

export type SeedBackup = {
  // 置くファイルの名前。渡さなければ、savedAt と kind から作る（番号なし）
  name?: string
  savedAt: string
  kind?: 'auto' | 'manual'
  reason?: string | null
  keep?: boolean
  memo?: string | null
  // 写した日時。渡さなければ savedAt と同じ
  takenAt?: string
  // 元の内容に入れておく変更（事業所の ID・年を変えるなど）
  edit?: (original: Json) => Json
}

// 保存先に、バックアップのファイルを直に置く（アプリが前に取った分の代わり）。元の内容は、source のファイルのいまの内容の savedAt を変えたもの。
// 置いた名前を返す
export async function seedBackup(storage: LedgerStorage, folder: string, source: string, seed: SeedBackup): Promise<string> {
  const kind = seed.kind ?? 'auto'
  const name = seed.name ?? `${stampOf(seed.savedAt)}-${kind}.json`
  const current = await readJson(storage, folder, source)
  const original = (seed.edit ?? ((value) => value))({ ...current, savedAt: seed.savedAt })
  const vouchers = Array.isArray(original.vouchers) ? (original.vouchers as { draft: boolean }[]) : null
  const backup: BackupInfo = {
    kind,
    reason: seed.reason ?? null,
    memo: seed.memo ?? null,
    keep: seed.keep ?? kind === 'manual',
    takenAt: seed.takenAt ?? seed.savedAt,
    voucherCount: vouchers === null ? null : vouchers.filter((voucher) => !voucher.draft).length,
  }
  await storage.saveText(folder, `${backupDirOf(source)}/${name}`, `${JSON.stringify({ ...original, backup }, null, 2)}\n`, DEVICE_ID)
  return name
}

// 保存先に、中身を決めたファイルを直に置く（読めないファイル・クラウドが作った写しの代わり）
export async function seedText(storage: LedgerStorage, folder: string, path: string, text: string): Promise<void> {
  await storage.saveText(folder, path, text, DEVICE_ID)
}
