// アプリの更新の手順（要件定義.md 3章「アプリの更新」）。元のウインドウだけが持つ。
// 起動したときの確認は、失敗しても何も出さない。落とす・入れ替えるのは、使う人が「更新」を押したときだけ。
// 入れ替える前に帳簿の保存とバックアップを終え、入れ替えたあとに、アプリの終了と同じ手順で帳簿を閉じてから開き直す。
import { computed, shallowRef } from 'vue'
import { AppUpdateError, type AppUpdater } from '../storage/types'
import { describeUpdateFailure, errorMessage } from './errorText'

// 保存できない変更が残っているので、入れ替えなかった。message は保存できなかった理由
export class UnsavedBeforeUpdateError extends Error {}

export type UpdateDialogState =
  | { type: 'checking' }
  | { type: 'latest'; version: string }
  | { type: 'confirm'; version: string }
  // percent は、大きさが分からない間は null
  | { type: 'downloading'; version: string; percent: number | null }
  // 保存して入れ替えている間。やめられない
  | { type: 'installing'; version: string }
  // retry は「もう一度試す」でやり直すこと。null は、アプリが元の場所に無く、やり直せないとき
  | { type: 'failed'; message: string; retry: 'check' | 'update' | null }
  // 入れ替えは済んだが、帳簿を閉じられないので開き直していない
  | { type: 'notRestarted' }

export type AppUpdateDeps = {
  updater: AppUpdater
  // 入力中の値を確定し、帳簿の保存とバックアップを終える。保存できない変更が残るときは UnsavedBeforeUpdateError で失敗する
  save: () => Promise<void>
  // アプリが終わる前の後始末（保存・別ウインドウを閉じる・開いている印を消す）を終える
  finish: () => Promise<void>
}

export function createAppUpdate({ updater, save, finish }: AppUpdateDeps) {
  const newVersion = shallowRef<string | null>(null)
  const dialog = shallowRef<UpdateDialogState | null>(null)
  // 窓を閉じたあとに終わった、前の確認・前に落としたものの結果を使わないための番号
  let runNo = 0
  // 前のダウンロードを止める要求。次のダウンロードを止めないように、終わるのを待ってから始める
  let canceling: Promise<void> = Promise.resolve()

  async function checkAtStartup(): Promise<void> {
    try {
      newVersion.value = (await updater.check()).newVersion
    } catch (error) {
      console.error('起動したときに、新しいバージョンを確かめられない', error)
    }
  }

  async function check(): Promise<void> {
    if (dialog.value !== null && dialog.value.type !== 'failed') return
    const run = ++runNo
    dialog.value = { type: 'checking' }
    try {
      const result = await updater.check()
      newVersion.value = result.newVersion
      if (run !== runNo) return
      dialog.value = result.newVersion === null ? { type: 'latest', version: result.currentVersion } : { type: 'confirm', version: result.newVersion }
    } catch (error) {
      if (run !== runNo) return
      dialog.value = { type: 'failed', message: describeUpdateFailure(error), retry: 'check' }
    }
  }

  function askUpdate(): void {
    if (dialog.value === null && newVersion.value !== null) dialog.value = { type: 'confirm', version: newVersion.value }
  }

  async function update(): Promise<void> {
    const version = newVersion.value
    const type = dialog.value?.type
    if (version === null || (type !== 'confirm' && type !== 'failed')) return
    const run = ++runNo
    dialog.value = { type: 'downloading', version, percent: null }
    try {
      await canceling
      if (run !== runNo) return
      await updater.download((percent) => {
        if (run === runNo && dialog.value?.type === 'downloading') dialog.value = { type: 'downloading', version, percent }
      })
      if (run !== runNo) return
      dialog.value = { type: 'installing', version }
      await save()
      await updater.install()
    } catch (error) {
      if (run !== runNo) return
      const message = error instanceof UnsavedBeforeUpdateError
        ? `保存できていない変更があるので、更新しませんでした。${errorMessage(error)}`
        : describeUpdateFailure(error)
      const isAppMissing = error instanceof AppUpdateError && error.kind === 'notRestored'
      if (isAppMissing) newVersion.value = null
      dialog.value = { type: 'failed', message, retry: isAppMissing ? null : 'update' }
      return
    }
    try {
      await finish()
      await updater.restart()
    } catch (error) {
      console.error('入れ替えたあとに、開き直せない', error)
      newVersion.value = null
      dialog.value = { type: 'notRestarted' }
    }
  }

  function retry(): Promise<void> {
    return dialog.value?.type === 'failed' && dialog.value.retry === 'check' ? check() : update()
  }

  function closeDialog(): void {
    if (dialog.value?.type === 'installing') return
    if (dialog.value?.type === 'downloading') {
      canceling = updater.cancelDownload().catch((error: unknown) => console.error('ダウンロードを止められない', error))
    }
    runNo += 1
    dialog.value = null
  }

  return {
    newVersion: computed(() => newVersion.value),
    dialog: computed(() => dialog.value),
    checkAtStartup, check, askUpdate, update, retry, closeDialog,
    dispose: updater.onCheckRequested(() => void check()),
  }
}

export type AppUpdate = ReturnType<typeof createAppUpdate>
