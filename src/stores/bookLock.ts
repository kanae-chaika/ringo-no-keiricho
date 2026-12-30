// 年度のフォルダの locks/ にある、開いている間の印の読み書き（保存形式.md 7章「開いている間の印」）。
// ほかの端末の開いている印を読む・書ける帳簿として開いている間に印を書いて1分ごとに書き直す・閉じたときに消す。
// 印の名前・中身・時間の決まりは core/io の関数を使う。ファイルの読み書きは LedgerStorage だけを通す。
// 印を読めない・書けない・消せないときも、帳簿を開く・閉じる・終わるのは止めない（理由は記録に残す）。
import { LOCK_DIR, LOCK_HEARTBEAT_MS, findActiveOtherLocks, lockFilePath, parseLock, serializeLock } from '@core/io'
import type { BookLock } from '@core/io'
import type { DirEntry, LedgerStorage } from '../storage/types'
import { formatDateTime } from './dateTime'

// 帳簿の開き方（保存形式.md 7章）。write は書ける帳簿、readOnly は閲覧のみ（年度のフォルダに何も書かない）
export type LedgerAccess = 'write' | 'readOnly'

export type BookLockDeps = {
  storage: LedgerStorage
  now: () => Date
  // この端末の ID と名前（印に書く。アプリの設定にある）
  device: () => { deviceId: string; deviceName: string | null }
}

export function createBookLock(deps: BookLockDeps) {
  const { storage } = deps
  // 開いている帳簿の年度のフォルダと開き方、書ける帳簿なら印の書き直し。メモリだけに持つ。
  // パソコンを見分ける値は、印の端末の ID だけ。ウインドウ・開いた回は、この store と openedCount で見分ける（同じパソコンの別のウインドウを、ほかのパソコンと間違えないため）。
  // 閉じたとき（ほかの帳簿への切り替え・はじめの画面に戻る・ウインドウを閉じる・アプリの終了）に null にする。同じ年度のフォルダを開き直すときは残す
  type Hold = { folder: string; access: LedgerAccess; openedAt: string; heartbeat: ReturnType<typeof setInterval> | null }
  let current: Hold | null = null
  // 印の書き込みと消すのは、1つずつ順に行う（消したあとに書き直しが印を作り直したり、開き直して書いた印を、前の分の消す処理が消したりしないため）
  let queue: Promise<void> = Promise.resolve()

  // 年度のフォルダの locks/ にある、ほかの端末の開いている印。自分の端末の ID の印と、読めない印は数えない。
  // locks/ を読めないときは、印が無いものとする（開くのは止めない。年度のフォルダそのものを読めなければ、開くときに理由が出る）
  async function readActiveOtherLocks(yearFolder: string): Promise<BookLock[]> {
    const { deviceId } = deps.device()
    let entries: DirEntry[]
    try {
      entries = await storage.listDir(yearFolder, LOCK_DIR)
    } catch (error) {
      console.error('開いている間の印を読めない', yearFolder, error)
      return []
    }
    const locks: BookLock[] = []
    for (const entry of entries) {
      const path = `${LOCK_DIR}/${entry.name}`
      if (entry.isDirectory || path === lockFilePath(deviceId)) continue
      try {
        const lock = parseLock(await storage.readText(yearFolder, path))
        if (lock !== null) locks.push(lock)
      } catch (error) {
        console.error('開いている間の印を読めない', yearFolder, path, error)
      }
    }
    return findActiveOtherLocks(locks, deviceId, deps.now())
  }

  // その年度のフォルダを開いているときの開き方。開いていなければ null
  function heldAccess(yearFolder: string): LedgerAccess | null {
    return current !== null && current.folder === yearFolder ? current.access : null
  }

  // 開いている間の印を書く（heartbeatAt は今の日時）
  function write(hold: Hold): Promise<void> {
    const run = async (): Promise<void> => {
      if (current !== hold) return
      const { deviceId, deviceName } = deps.device()
      const lock: BookLock = { deviceId, deviceName, openedAt: hold.openedAt, heartbeatAt: formatDateTime(deps.now()) }
      try {
        await storage.saveText(hold.folder, lockFilePath(deviceId), serializeLock(lock), deviceId)
      } catch (error) {
        console.error('開いている間の印を書けない', hold.folder, error)
      }
    }
    queue = queue.then(run)
    return queue
  }

  // 年度のフォルダの帳簿を、access の開き方で開いたことにする。書ける帳簿なら印を書き、1分ごとに書き直す。
  // 同じ年度のフォルダを同じ開き方で開き直すときは、印も書き直しもそのまま続ける。別の帳簿を開くときは、前の帳簿を閉じる
  async function hold(yearFolder: string, access: LedgerAccess): Promise<void> {
    if (current !== null && current.folder === yearFolder && current.access === access) return
    await release()
    const next: Hold = { folder: yearFolder, access, openedAt: formatDateTime(deps.now()), heartbeat: null }
    current = next
    if (access === 'readOnly') return
    next.heartbeat = setInterval(() => {
      void write(next)
    }, LOCK_HEARTBEAT_MS)
    await write(next)
  }

  // 開いている帳簿を閉じたことにする。書き直しを止め、書ける帳簿なら印を消す
  async function release(): Promise<void> {
    const held = current
    if (held === null) return
    current = null
    if (held.heartbeat !== null) clearInterval(held.heartbeat)
    if (held.access === 'readOnly') return
    const run = async (): Promise<void> => {
      try {
        await storage.removeFile(held.folder, lockFilePath(deps.device().deviceId))
      } catch (error) {
        console.error('開いている間の印を消せない', held.folder, error)
      }
    }
    queue = queue.then(run)
    await queue
  }

  return { readActiveOtherLocks, heldAccess, hold, release }
}
