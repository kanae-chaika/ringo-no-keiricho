// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { Filing } from '@core/model'
import { utf8Bytes, yayoiCsv, yayoiSingle } from '../fixtures/journalCsv'
import { IMPORT_FOLDER, IMPORT_NOW, IMPORT_OFFICE, IMPORT_YEAR, IMPORTED, UNDO_IMPORT, chooseCsvSource, mainOf, mountImportPage, pickFile, pressImport, withImportFile } from './importPage'
import { click, clickableByName, compact, mountApp, textOf } from './mountApp'
import { PAGE_NAME as PROCEDURES, clickInDialog, openNoticeDialog, writeProcedures } from './procedures'
import { createTestStorage } from './support'

enableAutoUnmount(afterEach)

// 事務手続の書類が無いことの知らせを、取り込みの途中に出さず、取り込んだあとか、取り込まずに離れたときに出す（要件定義.md 5.11）
const CREATED = `${IMPORT_YEAR}年の帳簿を作りました`
const IMPORTED_TITLE = `${IMPORT_YEAR}年の帳簿に取り込みました`
const USAGE_LINK = '青色申告特別控除を受けるためには'

function noticeTitle(): string | null {
  const dialog = openNoticeDialog()
  return dialog === null ? null : compact(dialog.querySelector('b')?.textContent ?? '')
}

function requireDialog(): HTMLElement {
  const dialog = openNoticeDialog()
  if (dialog === null) throw new Error('窓が出ていない')
  return dialog
}

async function createForImport(filing: Filing = 'blue') {
  const { storage, state } = withImportFile(createTestStorage())
  const mounted = await mountApp(storage, IMPORT_NOW)
  const created = await mounted.session.createAndOpen({ name: IMPORT_OFFICE, filing, year: IMPORT_YEAR }, 'import')
  if (!created.ok) throw new Error('帳簿を作れなかった')
  await flushPromises()
  return { ...mounted, files: state }
}

type Mounted = Pick<Awaited<ReturnType<typeof createForImport>>, 'wrapper' | 'store' | 'files'>

async function importCsv({ wrapper, store, files }: Mounted): Promise<void> {
  await chooseCsvSource(wrapper)
  await pickFile(wrapper, files, '架空の仕訳.csv', utf8Bytes(yayoiCsv([yayoiSingle(`${IMPORT_YEAR}/01/10`, '消耗品費', '現金', 1280)])))
  await pressImport(wrapper, store)
  expect(textOf(mainOf(wrapper))).toContain(IMPORTED)
}

async function openMenu(wrapper: VueWrapper, name: string): Promise<void> {
  await click(clickableByName(wrapper.get('nav'), name))
  await flushPromises()
}

describe('取り込むために帳簿を作ったとき', () => {
  it('作った直後は出さず、取り込みが終わってから出す。そのあとほかの画面へ移っても、もう出さない', async () => {
    const mounted = await createForImport()
    expect(noticeTitle()).toBeNull()

    await importCsv(mounted)

    expect(noticeTitle()).toBe(IMPORTED_TITLE)
    await clickInDialog(requireDialog(), 'あとで作る')
    await openMenu(mounted.wrapper, '摘要')
    expect(noticeTitle()).toBeNull()
  })

  it('取り込まずにほかの画面へ移ると、移った画面の上に1回だけ出す', async () => {
    const { wrapper } = await createForImport()

    await openMenu(wrapper, '摘要')

    expect(noticeTitle()).toBe(CREATED)
    expect(textOf(mainOf(wrapper).get('h1'))).toBe('摘要')
    await clickInDialog(requireDialog(), 'あとで作る')
    await openMenu(wrapper, 'データの取り込み')
    await openMenu(wrapper, '摘要')
    expect(noticeTitle()).toBeNull()
  })

  it('取り込まずに事務手続の書類の画面へ移ったときは出さない', async () => {
    const { wrapper } = await createForImport()

    await openMenu(wrapper, PROCEDURES)
    expect(noticeTitle()).toBeNull()
    await openMenu(wrapper, '摘要')

    expect(noticeTitle()).toBeNull()
  })

  it('取り込まずに、はじめの画面へ戻ったときは出さない。開き直しても出さない', async () => {
    const { wrapper, session } = await createForImport()

    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))
    await flushPromises()
    expect(session.view.value).toBe('start')
    expect(noticeTitle()).toBeNull()
    await session.openBook(IMPORT_FOLDER)
    await flushPromises()

    expect(noticeTitle()).toBeNull()
  })

  it('使い方の画面の上に出た窓のリンクでも、使い方の項目が切り替わる', async () => {
    const { wrapper } = await createForImport()
    await openMenu(wrapper, '使い方')
    expect(textOf(wrapper.get('main article h2'))).not.toBe(USAGE_LINK)

    await clickInDialog(requireDialog(), USAGE_LINK)

    expect(noticeTitle()).toBeNull()
    expect(textOf(wrapper.get('main article h2'))).toBe(USAGE_LINK)
  })

  it('白色申告の帳簿では、離れても取り込んでも出さない', async () => {
    const mounted = await createForImport('white')
    await openMenu(mounted.wrapper, '摘要')
    expect(noticeTitle()).toBeNull()
    await openMenu(mounted.wrapper, 'データの取り込み')

    await importCsv(mounted)

    expect(noticeTitle()).toBeNull()
  })
})

describe('今ある帳簿に取り込んだとき', () => {
  it('書類が無ければ出し、取り込みを取り消してもう一度取り込むと、また出す', async () => {
    const mounted = await mountImportPage()

    await importCsv(mounted)
    expect(noticeTitle()).toBe(IMPORTED_TITLE)
    await clickInDialog(requireDialog(), 'あとで作る')
    await click(clickableByName(mainOf(mounted.wrapper), UNDO_IMPORT))
    await flushPromises()
    expect(noticeTitle()).toBeNull()

    await importCsv(mounted)

    expect(noticeTitle()).toBe(IMPORTED_TITLE)
  })

  it('窓を出している間の command + Z では、後ろの取り込みを取り消さない', async () => {
    const mounted = await mountImportPage()
    await importCsv(mounted)
    const undoKey = () => new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true })

    requireDialog().querySelector('button')?.dispatchEvent(undoKey())
    await flushPromises()
    expect(mounted.store.year.value?.vouchers).toHaveLength(1)

    // 窓を閉じたあとは、今までどおり取り消せる
    await clickInDialog(requireDialog(), 'あとで作る')
    document.body.dispatchEvent(undoKey())
    await flushPromises()
    expect(mounted.store.year.value?.vouchers).toHaveLength(0)
  })

  it('書類があれば出さない', async () => {
    const mounted = await mountImportPage((storage) =>
      writeProcedures(storage, IMPORT_FOLDER, [{ from: '2027-01-01', operator: '架空 太郎', deadline: '取引の日から2か月以内', location: '事務所のパソコン', other: '' }]),
    )

    await importCsv(mounted)

    expect(noticeTitle()).toBeNull()
  })
})
