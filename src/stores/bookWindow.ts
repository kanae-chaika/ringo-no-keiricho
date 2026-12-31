import { computed, effectScope, inject, nextTick, shallowRef, watch, watchEffect } from 'vue'
import type { InjectionKey } from 'vue'
import { cashbookTabKey, listCashbookTabs, takenPlaceOf } from '@core/ledger'
import type { LedgerStorage } from '../storage/types'
import { viewOnlyStorage } from '../storage/viewOnlyStorage'
import { createLedgerStore } from './ledger'
import { createAppSession } from './appSession'
import { createAppUpdate, UnsavedBeforeUpdateError } from './appUpdate'
import type { AppContext } from './appContext'
import { connectLedger } from './ledgerLink'
import type { ViewBook } from './yearFiles'
import { canOpenInPane, isPageId } from './pages'
import type { PageId } from './pages'
import { describeWindowFailure, errorMessage, SettingsIoError, YEAR_MISMATCH } from './errorText'

type WindowRequest = {
  book: ViewBook
  isCurrent: boolean
  page: PageId
  state?: ReturnType<AppContext['session']['exportPaneState']>
}

function keyOf(book: ViewBook) {
  return JSON.stringify([book.folder, book.fileName])
}

class WindowOpenError extends Error {}

export async function createBookWindow(storage: LedgerStorage, now: () => Date, random: () => number) {
  const bridge = storage.windows
  const isMain = !bridge || bridge.label === 'main'
  const hasLeft = shallowRef(true)
  const right = shallowRef<(AppContext & { isCurrent: boolean }) | null>(null)
  const isRightActive = shallowRef(false)
  const notice = shallowRef<{ source: 'yearMenu' | 'window'; message: string } | null>(null)
  const failure = computed(() => notice.value?.message ?? '')
  function showFailure(message: string): void {
    notice.value = { source: 'window', message }
  }
  function showYearMenuFailure(message: string): void {
    notice.value = { source: 'yearMenu', message }
  }
  function clearYearMenuFailure(): void {
    if (notice.value?.source === 'yearMenu') notice.value = null
  }
  const isBusy = shallowRef(false)
  const isSwitchingYear = shallowRef(false)
  // 年度の画面の操作（確定・選び直しなど）が終わるのを待っている間。途中で別の年度を開くと操作が取りやめになるので、上のバーと共有する
  const isYearActionRunning = shallowRef(false)
  const scope = effectScope(true)
  let rightScope = effectScope(true)
  async function openPane(request: WindowRequest, isRight: boolean) {
    const { book, page, state } = request
    if ((!isPageId(page) || !canOpenInPane(page)) && !state) throw new Error('画面の指定が正しくありません')
    const store = createLedgerStore({ storage: viewOnlyStorage(storage), now, random, isViewOnly: true })
    await store.initialize(!isRight)
    const result = await store.openLedger(book.folder, book.fileName)
    if (!result.ok) throw new Error('message' in result ? result.message : '帳簿を開けません')
    if (store.year.value?.year !== book.year) throw new Error(YEAR_MISMATCH)
    return { store, session: paneSession(store, request, isRight) }
  }

  function paneSession(store: AppContext['store'], request: WindowRequest, isRight: boolean) {
    const session = (isRight ? rightScope : scope).run(() => createAppSession({ store, now, isSecondary: true }))!
    if (request.state) session.importPaneState(request.state)
    else session.showPane(request.page)
    return session
  }

  let isCurrentChild = false
  async function failChild(error: unknown): Promise<never> {
    if (bridge && !isMain) {
      try {
        const reason = error instanceof SettingsIoError ? describeWindowFailure(error) : errorMessage(error)
        await bridge.completeTransfer(reason)
      } finally {
        await bridge.closeSelf()
        scope.stop()
      }
    }
    throw error
  }

  async function startChild() {
    if (!bridge) throw new Error('別ウインドウを開けません')
    try {
      const text = await bridge.takeRequest()
      if (!text) throw new Error('帳簿の指定がありません')
      const request: WindowRequest = JSON.parse(text)
      isCurrentChild = request.isCurrent
      return await openPane(request, false)
    } catch (error) {
      return failChild(error)
    }
  }
  function startMain() {
    const store = createLedgerStore({ storage, now, random, waitForWindowExports: waitForAllExports })
    return { store, session: createAppSession({ store, now }) }
  }
  const left = isMain ? startMain() : await startChild()
  const { store, session } = left
  scope.run(() => {
    let previousFolder = store.folder.value
    let previousFile = store.openedYearFile.value
    // 帳簿を採用した時点で消し、そのあと設定の書き込みなどで出る新しい理由は残す。
    watch(store.openedCount, () => {
      const folder = store.folder.value
      const file = store.openedYearFile.value
      const hasChangedBook = folder !== previousFolder || file !== previousFile
      previousFolder = folder
      previousFile = file
      if (hasChangedBook && notice.value?.source === 'window') notice.value = null
    }, { flush: 'sync' })
  })

  async function runYearSwitch(action: () => Promise<void>): Promise<void> {
    if (isSwitchingYear.value) return
    isSwitchingYear.value = true
    try {
      await action()
    } finally {
      isSwitchingYear.value = false
    }
  }
  function openYearBook(folder: string, fileName: string): Promise<void> {
    return runYearSwitch(() => session.openBook(folder, fileName))
  }
  const printing = computed(() => right.value?.session.printRequest.value ? right.value : session.printRequest.value ? left : null)
  const active = computed(() => isRightActive.value && right.value ? right.value : left)
  async function catalog() {
    const folder = store.folder.value
    const fileName = store.openedYearFile.value
    const year = store.year.value?.year
    if (!folder || !fileName || !year) throw new Error('帳簿を開いていません')
    return { current: { folder, fileName, year, mark: null }, others: await store.viewBooks() }
  }
  async function waitForExports() {
    await session.waitForExport()
    await right.value?.session.waitForExport()
  }
  const connection = bridge && await connectLedger(bridge, store, catalog, waitForExports, session.requestSaveCurrentPoint).catch(failChild)
  if (bridge && !isMain) {
    try {
      if (isCurrentChild) await connection?.follow(store)
      await bridge.completeTransfer(null)
    } catch (error) {
      connection?.dispose()
      await failChild(error)
    }
  }
  const stopClose = !isMain ? storage.onCloseRequested(async () => {
    await waitForExports()
    return true
  }) : undefined

  const places = computed(() => {
    if (connection) return connection.places.value
    const current = right.value?.store
    if (!current?.folder.value || !current.openedYearFile.value) return []
    return [{ kind: 'split' as const, folder: current.folder.value, fileName: current.openedYearFile.value }]
  })
  const canCloseLeft = computed(() => isMain && right.value?.isCurrent === true)

  async function run(operation: () => Promise<void>) {
    if (isBusy.value) return
    isBusy.value = true
    notice.value = null
    try {
      await operation()
      await connection?.refresh()
    } catch (error) {
      const reason = describeWindowFailure(error instanceof WindowOpenError ? error.cause : error)
      showFailure(error instanceof WindowOpenError
        ? `別ウインドウで開けませんでした。再度お試しください（${reason}）`
        : reason)
    } finally {
      isBusy.value = false
    }
  }

  async function openWindow(request: WindowRequest, isMoving: boolean) {
    if (!bridge) return
    try {
      if (!await bridge.openWindow(keyOf(request.book), JSON.stringify(request), isMoving)) {
        throw new Error(isMoving ? '移動先を確保できません' : '表示先を確保できません')
      }
    } catch (error) {
      throw new WindowOpenError('別ウインドウで開けませんでした', { cause: error })
    }
  }

  async function open(mode: 'split' | 'window', request: WindowRequest) {
    if (!canOpenInPane(request.page) || takenPlaceOf(places.value, request.book)) return
    await run(async () => {
      if (mode === 'window') return openWindow(request, false)
      if (right.value || (bridge && !(await bridge.setPlaces(keyOf(request.book))))) return
      try {
        const pane = await openPane(request, true)
        rightScope.run(() => watch(store.zoomPercent, percent => void pane.store.followZoom(percent, false), { immediate: true }))
        if (request.isCurrent) {
          if (isMain) rightScope.run(() => watchEffect(() => pane.store.receiveSnapshot(store.snapshot())))
          else if (connection) stopFollowingRight = await connection.follow(pane.store)
        }
        right.value = { ...pane, isCurrent: request.isCurrent }
        isRightActive.value = true
      } catch (error) {
        stopRightScope()
        await bridge?.setPlaces(null)
        throw error
      }
    })
  }

  let stopFollowingRight: (() => void) | undefined
  function stopRightScope() {
    stopFollowingRight?.()
    stopFollowingRight = undefined
    rightScope.stop()
    rightScope = effectScope(true)
  }

  async function removeRight(isPromoting: boolean) {
    const pane = right.value
    if (!pane) return
    if (isPromoting) {
      const year = pane.store.year.value
      const { tabKey } = pane.session.pageState.cashbook
      if (year) {
        const keys = listCashbookTabs(year, pane.store.addedCashbookTabs.value).map(cashbookTabKey)
        if (!keys.some(key => key === tabKey.value)) tabKey.value = keys[0] ?? null
      }
      hasLeft.value = false
    }
    right.value = null
    isRightActive.value = false
    await nextTick()
    if (isPromoting) {
      session.importPaneState(pane.session.exportPaneState())
      hasLeft.value = true
    }
    stopRightScope()
  }
  async function close(isLeft: boolean) {
    if (isLeft && !canCloseLeft.value) return
    await run(async () => {
      await bridge?.setPlaces(null)
      await removeRight(isLeft)
    })
  }
  async function move() {
    const pane = right.value
    if (!pane || !bridge) return
    await run(async () => {
      const { folder, openedYearFile, year } = pane.store
      if (!folder.value || !openedYearFile.value || !year.value) throw new Error('帳簿を開いていません')
      const book = { folder: folder.value, fileName: openedYearFile.value, year: year.value.year, mark: null }
      const request: WindowRequest = { book, isCurrent: pane.isCurrent, page: pane.session.history.current.value, state: pane.session.exportPaneState() }
      await openWindow(request, true)
      await removeRight(false)
    })
  }
  async function waitForAllExports() {
    await waitForExports()
    await connection?.waitForChildren()
  }
  if (isMain) session.onFinderRequest(async () => {
    await waitForAllExports()
    // 移動元が右側の片付けを終えるまで、Finder の要求を取り出さない。
    if (isBusy.value) await new Promise<void>(resolve => {
      const stop = watch(isBusy, isRunning => {
        if (isRunning) return
        stop()
        resolve()
      })
    })
  })
  if (isMain) session.onBookSwitch(async () => {
    if (isBusy.value) return false
    isBusy.value = true
    try {
      if (bridge) {
        await waitForAllExports()
        await bridge.closeOthers()
      }
      if (right.value) {
        await bridge?.setPlaces(null)
        await removeRight(false)
      }
      return true
    } catch (error) {
      showFailure(describeWindowFailure(error))
      return false
    } finally {
      isBusy.value = false
    }
  })
  // アプリの更新。更新できるのは元のウインドウだけ（ブラウザ用と、閲覧のみの別ウインドウでは null）
  const update = isMain && storage.updater
    ? createAppUpdate({
        updater: storage.updater,
        save: async () => {
          const pending = await store.saveBeforeUpdate()
          if (pending !== null) throw new UnsavedBeforeUpdateError(pending.message)
        },
        finish: store.finishBeforeExit,
      })
    : null
  return {
    update,
    left, hasLeft, right, printing, active, isRightActive, canCloseLeft, places, open, close, move, failure,
    showFailure, showYearMenuFailure, clearYearMenuFailure,
    isMain, canOpenWindow: !!bridge, isBusy, isSwitchingYear, isYearActionRunning, openYearBook, runYearSwitch,
    catalog: connection?.catalog ?? catalog,
    dispose() {
      stopClose?.()
      update?.dispose()
      connection?.dispose()
      scope.stop()
      stopRightScope()
    },
  }
}

export const BOOK_WINDOW: InjectionKey<Awaited<ReturnType<typeof createBookWindow>>> = Symbol('bookWindow')
export function useBookWindow() {
  const book = inject(BOOK_WINDOW)
  if (!book) throw new Error('ウインドウがありません')
  return book
}
