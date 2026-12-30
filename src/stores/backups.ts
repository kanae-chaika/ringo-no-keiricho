// 年度のフォルダの backups/ の読み書き（保存形式.md 6章「バックアップ」）。バックアップを書く・一覧を読む・消す・メモを変える・自動の分を間引く。
// 名前と中身の決まりは core/io の関数を使う。ファイルの読み書きは LedgerStorage だけを通す。帳簿のファイル（年度のファイル・office.json）は読むだけで、書かない。
// 同じバックアップのフォルダへの書き込みと削除は、1つずつ順に行う（一覧を見てから名前の番号を決めるので、同時に走ると同じ名前を選ぶため）。
import { computed, shallowRef } from 'vue'
import {
  backupFolderPath,
  classifyBackup,
  compareListedBackups,
  parseBackupFileName,
  parseOfficeFile,
  parseYearFile,
  planBackupFile,
  sameSlotBackupNames,
  selectBackupsToPrune,
  withBackupMemo,
} from '@core/io'
import type { BackupIdentity, BackupInfo, BackupSource, ClassifiedBackup, FileIssue, JsonObject, ListedBackup } from '@core/io'
import { confirmedVouchers } from '@core/ledger'
import type { LedgerStorage } from '../storage/types'
import { formatDateTime } from './dateTime'
import { OFFICE_FILE_NAME } from './yearFiles'

export type BackupStoreDeps = {
  storage: LedgerStorage
  now: () => Date
  // この端末の ID（一時ファイルの名前に使う）
  deviceId: () => string
}

// バックアップの種類・節目の理由・消さないか（backup の kind・reason・keep）
export type BackupMark = Pick<BackupInfo, 'kind' | 'reason' | 'keep'>

// その日の自動の分（6章）
const DAILY: BackupMark = { kind: 'auto', reason: null, keep: false }

// 元のファイルの、いまディスクにある内容をバックアップに書いた結果。
//   written: 書いた（name は書いたファイルの名前、identity は元のファイル）
//   same: 中身が同じものが既にあるので、書かなかった
//   unreadable: 元のファイルが読み込みの検査を通らないので、書かなかった
export type DiskBackupResult = { type: 'written'; name: string; identity: BackupIdentity } | { type: 'same' } | { type: 'unreadable'; issues: FileIssue[] }

// メモを変えた結果。unchanged は、メモが今と同じなので書かなかった。unreadable は、JSON として読めない・backup が無いので書かなかった
export type BackupMemoResult = 'written' | 'unchanged' | 'unreadable'

// バックアップのファイルを書けなかったこと。path は、書こうとしたファイルの、年度のフォルダの中の場所
export class BackupWriteError extends Error {
  constructor(
    readonly path: string,
    readonly cause: unknown,
  ) {
    super(`バックアップを書けません: ${path}`)
  }
}

export function createBackupStore(deps: BackupStoreDeps) {
  const { storage } = deps
  // バックアップを書いた・消した・変えた回数（画面が一覧を読み直すため）
  const changeCount = shallowRef(0)
  // バックアップのフォルダ（年度のフォルダの場所と、元のファイルの名前）ごとの、書き込み・削除の待ち
  const queues = new Map<string, Promise<void>>()

  // 同じバックアップのフォルダへの書き込み・削除を、前のものが終わってから行う。前のものが失敗しても行う（失敗は、頼んだ呼び出し元に返している）。
  // 別の年度のフォルダ・別のファイルの分は待たない（前の帳簿のバックアップを書いている間も、次の帳簿を開けるように）
  function enqueue<T>(yearFolder: string, fileName: string, task: () => Promise<T>): Promise<T> {
    const key = `${yearFolder}\n${fileName}`
    const result = (queues.get(key) ?? Promise.resolve()).then(task, task)
    queues.set(
      key,
      result.then(
        () => undefined,
        () => undefined,
      ),
    )
    return result
  }

  async function fileNamesIn(yearFolder: string, dir: string): Promise<string[]> {
    return (await storage.listDir(yearFolder, dir)).filter((entry) => !entry.isDirectory).map((entry) => entry.name)
  }

  // 開いている帳簿の backups/<名前>/ の中の、決まった名前の形のファイルの場所。名前の形が違えば失敗する（フォルダの外や、アプリが作っていないファイルを指さないため）
  function pathOf(fileName: string, name: string): string {
    if (parseBackupFileName(name) === null) throw new Error(`バックアップのファイルの名前でない: ${name}`)
    return `${backupFolderPath(fileName)}/${name}`
  }

  // バックアップを1つ書く。書いたファイルの名前を返す。中身が同じものが既にあれば、書かずに null を返す。既にあるファイルは上書きしない
  async function write(yearFolder: string, source: BackupSource): Promise<string | null> {
    const dir = backupFolderPath(source.fileName)
    const sameSlot: { name: string; text: string }[] = []
    for (const name of sameSlotBackupNames(await fileNamesIn(yearFolder, dir), source)) {
      sameSlot.push({ name, text: await storage.readText(yearFolder, `${dir}/${name}`) })
    }
    const planned = planBackupFile(source, sameSlot)
    if (planned === null) return null
    try {
      await storage.saveText(yearFolder, planned.path, planned.text, deps.deviceId())
    } catch (error) {
      throw new BackupWriteError(planned.path, error)
    }
    changeCount.value += 1
    return planned.name
  }

  // 元のファイル（fileName）の、いまディスクにある内容をバックアップに書く。元の内容は、読んだ JSON のまま書く
  async function backUpDisk(yearFolder: string, fileName: string, mark: BackupMark): Promise<DiskBackupResult> {
    const text = await storage.readText(yearFolder, fileName)
    let savedAt: string
    let voucherCount: number | null
    let identity: BackupIdentity
    if (fileName === OFFICE_FILE_NAME) {
      const parsed = parseOfficeFile(text)
      if (!parsed.ok) return { type: 'unreadable', issues: parsed.issues }
      savedAt = parsed.value.savedAt
      voucherCount = null
      identity = { target: 'office', officeId: parsed.value.id }
    } else {
      const parsed = parseYearFile(text)
      if (!parsed.ok) return { type: 'unreadable', issues: parsed.issues }
      savedAt = parsed.value.savedAt
      voucherCount = confirmedVouchers(parsed.value.vouchers).length
      identity = { target: 'year', officeId: parsed.value.officeId, year: parsed.value.year }
    }
    const backup: BackupInfo = { ...mark, memo: null, takenAt: formatDateTime(deps.now()), voucherCount }
    const name = await write(yearFolder, { fileName, savedAt, original: JSON.parse(text) as JsonObject, backup })
    return name === null ? { type: 'same' } : { type: 'written', name, identity }
  }

  // backups/<名前>/ にある、決まった名前の形のファイルと、中身を調べた結果。読めなかったファイルは、読めないものとして残す
  async function listIn(yearFolder: string, fileName: string, identity: BackupIdentity): Promise<ListedBackup[]> {
    const dir = backupFolderPath(fileName)
    const listed: ListedBackup[] = []
    for (const name of await fileNamesIn(yearFolder, dir)) {
      const parts = parseBackupFileName(name)
      if (parts === null) continue
      let content: ClassifiedBackup
      try {
        content = classifyBackup(await storage.readText(yearFolder, `${dir}/${name}`), identity)
      } catch (error) {
        console.error('バックアップのファイルを読めない', yearFolder, `${dir}/${name}`, error)
        content = { type: 'unreadable' }
      }
      listed.push({ name, parts, content })
    }
    return listed
  }

  // 新しい自動の分（writtenName）を書いたあとに、残す決まりから外れた自動の分を消す（6章）。消せなかった分は、そのまま残す
  async function prune(yearFolder: string, fileName: string, identity: BackupIdentity, writtenName: string): Promise<void> {
    const today = formatDateTime(deps.now()).slice(0, 10)
    const listed = await listIn(yearFolder, fileName, identity)
    for (const name of selectBackupsToPrune(listed, today, writtenName)) {
      try {
        await storage.removeFile(yearFolder, pathOf(fileName, name))
        changeCount.value += 1
      } catch (error) {
        console.error('古い自動のバックアップを消せない', yearFolder, fileName, name, error)
      }
    }
  }

  // その日の自動の分を取る。内容が変わっていなければ書かない。新しい分を書けたときだけ、古い分を間引く。
  // 帳簿を閉じる・切り替える・開くのを止めないよう、失敗しても投げず、理由を記録に残す
  function takeDailyBackup(yearFolder: string, fileName: string): Promise<void> {
    return enqueue(yearFolder, fileName, async () => {
      try {
        const result = await backUpDisk(yearFolder, fileName, DAILY)
        if (result.type === 'unreadable') console.error('自動のバックアップを取れない（元のファイルが検査を通らない）', yearFolder, fileName, result.issues)
        else if (result.type === 'written') await prune(yearFolder, fileName, result.identity, result.name)
      } catch (error) {
        console.error('自動のバックアップを取れない', yearFolder, fileName, error)
      }
    })
  }

  // メモだけを変えて、同じ名前のまま差し替える
  async function writeMemo(yearFolder: string, fileName: string, name: string, memo: string): Promise<BackupMemoResult> {
    const path = pathOf(fileName, name)
    const text = await storage.readText(yearFolder, path)
    const changed = withBackupMemo(text, memo)
    if (changed === null) return 'unreadable'
    if (changed === text) return 'unchanged'
    await storage.saveText(yearFolder, path, changed, deps.deviceId())
    changeCount.value += 1
    return 'written'
  }

  async function removeOne(yearFolder: string, fileName: string, name: string): Promise<void> {
    await storage.removeFile(yearFolder, pathOf(fileName, name))
    changeCount.value += 1
  }

  return {
    changeCount: computed(() => changeCount.value),
    // バックアップを1つ書く（元の内容を呼び出し元が持っているとき）。書けなければ失敗する
    write: (yearFolder: string, source: BackupSource) => enqueue(yearFolder, source.fileName, () => write(yearFolder, source)),
    // 元のファイルの、いまディスクにある内容をバックアップに書く。読めない・書けないときは失敗する
    backUpDisk: (yearFolder: string, fileName: string, mark: BackupMark) => enqueue(yearFolder, fileName, () => backUpDisk(yearFolder, fileName, mark)),
    takeDailyBackup,
    // 一覧（新しい順）。フォルダを読めなければ失敗する
    list: async (yearFolder: string, fileName: string, identity: BackupIdentity) => (await listIn(yearFolder, fileName, identity)).sort(compareListedBackups),
    // バックアップを1つ読んで、中身を調べる。読めなければ失敗する
    read: async (yearFolder: string, fileName: string, name: string, identity: BackupIdentity) => classifyBackup(await storage.readText(yearFolder, pathOf(fileName, name)), identity),
    // バックアップを1つ消す。消せなければ失敗する
    remove: (yearFolder: string, fileName: string, name: string) => enqueue(yearFolder, fileName, () => removeOne(yearFolder, fileName, name)),
    // メモを変える。読めない・書けないときは失敗する
    setMemo: (yearFolder: string, fileName: string, name: string, memo: string) => enqueue(yearFolder, fileName, () => writeMemo(yearFolder, fileName, name, memo)),
  }
}
