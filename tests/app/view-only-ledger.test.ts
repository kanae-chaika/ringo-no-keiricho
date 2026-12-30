// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { LedgerStore } from '../../src/stores/ledger'
import { V1_OFFICE_NAME, V1_YEAR, createVersion1Office, createVersion1Year, toFileText } from '../fixtures/version1Book'
import { windowHub } from './windowHub'
import { press } from './cashbookInput'
import { click, clickableByName, compact, textOf } from './mountApp'
import {
  PREVIOUS_TEXTS, PREVIOUS_YEAR, VIEW_ONLY_MARK, folderSnapshot, leftPane, openInPane, openSplit, paneMain, panes, prepareYears,
  rightPane, usePane,
} from './splitView'
import { OFFICE_FILE, createYearsStorage, mountBook, saveCashIncome, settle, setupWorkStore, writeNextYearBook, yearFileOf } from './yearsPage'
import type { YearsStorage } from './yearsPage'

enableAutoUnmount(afterEach)

// 別の年の帳簿（Issue 旧#61、要件定義.md 3章「別の年の帳簿」）。閲覧のみで、どの操作でも、その期のフォルダには何も書かない
// （開いている間の印・バックアップ・古い版から今の版に直した内容も書かない。保存形式.md 7章）。
// 本物の store と画面で、並べて表示の右に別の年を出して確かめる。書かないことは、保存先への書き込み・削除の記録と、
// フォルダの全部のファイル（locks/・backups/ の中も）の名前と中身を、前と後で比べて確かめる。
// 別ウインドウで開いた別の年は book-windows.test.ts で確かめる。

const PREVIOUS_LABEL = `${PREVIOUS_YEAR}年（前の年）`

async function mountCurrent() {
  const { target, folders } = await prepareYears({ hasRevision: false, hasBeforePrevious: false })
  const mounted = await mountBook(target.storage, folders.current)
  await settle(mounted.store)
  return { ...mounted, target, folders }
}

// 検索する言葉の欄（パネルの中の検索の画面）
function queryFieldIn(pane: DOMWrapper<Element>): HTMLInputElement {
  const found = Array.from(paneMain(pane).element.querySelectorAll('input')).filter((input) => {
    const id = input.getAttribute('id')
    const label = id === null ? null : document.querySelector(`label[for="${id}"]`)
    return compact(input.getAttribute('aria-label') ?? label?.textContent ?? '') === '検索する言葉'
  })
  if (found.length !== 1) throw new Error(`「検索する言葉」の欄が${found.length}個ある（1個のはず）`)
  return found[0]
}

describe('閲覧のみの印', () => {
  it('右に出した別の年には「閲覧のみ」の印を出し、開いている年度の左には出さない', async () => {
    const { wrapper } = await mountCurrent()

    await openSplit(wrapper, '出納帳', PREVIOUS_LABEL)

    expect(textOf(rightPane(wrapper))).toContain(VIEW_ONLY_MARK)
    expect(textOf(leftPane(wrapper))).not.toContain(VIEW_ONLY_MARK)
    expect(textOf(paneMain(rightPane(wrapper)))).toContain(PREVIOUS_TEXTS[0])
  })
})

describe('別の年を検索する', () => {
  it('別の年の側の ⌘F で開いた検索には、その期の仕訳だけが出る', async () => {
    const { wrapper, store } = await mountCurrent()
    saveCashIncome(store, 3000, '架空の開いている年度の売上')
    await settle(store)
    await openSplit(wrapper, '出納帳', PREVIOUS_LABEL)
    await usePane(rightPane(wrapper))

    await press('f', { metaKey: true })
    const input = queryFieldIn(rightPane(wrapper))
    input.focus()
    input.value = '架空'
    input.dispatchEvent(new Event('input', { bubbles: true }))
    await flushPromises()

    const found = textOf(paneMain(rightPane(wrapper)))
    for (const text of PREVIOUS_TEXTS) expect(found).toContain(text)
    expect(found).not.toContain('架空の開いている年度の売上')
  })
})

// 別の年を右に出し、閲覧のみの側でできる操作をひととおり試し、最後に帳簿を閉じる（はじめの画面へ戻る）
async function operateViewOnlyPane(wrapper: VueWrapper, store: LedgerStore, label: string, hub?: ReturnType<typeof windowHub>): Promise<void> {
  await openSplit(wrapper, '出納帳', label)
  // 前提: 右に、別の年の伝票が出ている（両方の帳簿に「架空の売上」の伝票がある）
  expect(textOf(paneMain(rightPane(wrapper)))).toContain('架空の売上')
  const sale = paneMain(rightPane(wrapper)).findAll('[data-voucher-id]').find(row => textOf(row).includes('架空の売上'))
  if (!sale) throw new Error('売上の行がない')
  await click(sale)
  expect(paneMain(rightPane(wrapper)).findAll('.book-row input:enabled')).toHaveLength(0)
  await usePane(rightPane(wrapper))
  for (const screen of ['振替伝票', '仕訳日記帳', '合計残高試算表', '勘定科目・補助科目', '摘要', '出納帳']) {
    await openInPane(rightPane(wrapper), screen)
    await usePane(rightPane(wrapper))
    await press('z', { metaKey: true })
    await press('z', { metaKey: true, shiftKey: true })
    await press('s', { metaKey: true })
    await settle(store)
  }
  if (hub) {
    await click(clickableByName(rightPane(wrapper), '別ウインドウで開く'))
    const child = await hub.mountChild()
    expect(textOf(child.wrapper.get('main'))).toContain('架空の売上')
    expect(await hub.close('book-1')).toBe(true)
    expect(await hub.close('main')).toBe(true)
    return
  }
  await click(clickableByName(rightPane(wrapper), '閉じる'))
  await settle(store)
  // 並べたまま帳簿を閉じる
  await openSplit(wrapper, '仕訳日記帳', label)
  await click(clickableByName(wrapper.get('header'), 'はじめの画面'))
  await settle(store)
}

async function expectUntouched(target: YearsStorage, folder: string, before: Record<string, string>): Promise<void> {
  expect(target.writesIn(folder)).toEqual([])
  expect(await folderSnapshot(target.inner, folder)).toEqual(before)
}

describe('別の年のフォルダに書かない', () => {
  it('今の版の別の年を開いて操作し、閉じても、そのフォルダのファイルは増えも変わりもしない', async () => {
    const { wrapper, store, target, folders } = await mountCurrent()
    const before = await folderSnapshot(target.inner, folders.previous)
    target.clearWrites()

    await operateViewOnlyPane(wrapper, store, PREVIOUS_LABEL)

    expect(panes(wrapper)).toHaveLength(0)
    await expectUntouched(target, folders.previous, before)
  })

  it('古い版（版1）の別の年を開いて操作し、閉じても、今の版に直した内容もバックアップも書かない', async () => {
    const target = createYearsStorage()
    await setupWorkStore(target.inner)
    const previous = await target.inner.createYearFolder(`${V1_YEAR}_${V1_OFFICE_NAME}`)
    if (previous === null) throw new Error('版1の年度のフォルダを作れなかった')
    await target.inner.saveText(previous, OFFICE_FILE, toFileText(createVersion1Office()), 'd_bbbbbbbbbbbb')
    await target.inner.saveText(previous, yearFileOf(V1_YEAR), toFileText(createVersion1Year()), 'd_bbbbbbbbbbbb')
    const current = await writeNextYearBook(target, previous, V1_YEAR)
    const hub = windowHub(target.storage)
    const { wrapper, store } = await mountBook(hub.storage, current, `${V1_YEAR + 1}-01-10T09:30:00+09:00`)
    await settle(store)
    // 前提: 版1の前年度は、開いている年度から読める別の年として見つかる
    expect((await store.listOtherYearRows()).map((row) => ({ year: row.year, isMissing: row.isMissing }))).toEqual([{ year: V1_YEAR, isMissing: false }])
    const before = await folderSnapshot(target.inner, previous)
    target.clearWrites()

    await operateViewOnlyPane(wrapper, store, `${V1_YEAR}年（前の年）`, hub)

    await store.flushSaves()
    await expectUntouched(target, previous, before)
    expect(Object.keys(before).every((path) => !path.startsWith('backups/') && !path.startsWith('locks/'))).toBe(true)
  })
})
