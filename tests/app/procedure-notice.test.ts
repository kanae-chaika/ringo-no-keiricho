// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Filing } from '@core/model'
import { press } from './cashbookInput'
import { click, clickableByName, compact, mountApp, storageWithLedgers, textOf } from './mountApp'
import { PAGE_NAME, clickInDialog, openNoticeDialog, writeProcedures } from './procedures'
import { createTestStorage, yearFolderOf } from './support'

enableAutoUnmount(afterEach)

// 新しい帳簿を作った直後に、事務手続の書類が無ければ1回だけ出す窓（要件定義.md 5.11、docs/design/InputStates.dc.html の16）。
const NOW = () => new Date('2027-01-05T09:30:00+09:00')
const OFFICE = '架空の事業所'
const TITLE = '2027年の帳簿を作りました'
const BODY = '事務手続の書類がまだありません。青色申告特別控除の最高額（75万円）を受けるために必要な書類です。詳細は使い方の青色申告特別控除を受けるためにはにあります。'
const USAGE_LINK = '青色申告特別控除を受けるためには'

afterEach(() => {
  vi.restoreAllMocks()
})

async function createAndOpen(input: { filing: Filing; year: number }) {
  const storage = createTestStorage()
  const mounted = await mountApp(storage, NOW)
  const created = await mounted.session.createAndOpen({ name: OFFICE, ...input })
  if (!created.ok) throw new Error(`帳簿を作れなかった: ${JSON.stringify(created)}`)
  await flushPromises()
  return { storage, folder: created.folder, ...mounted }
}

function requireDialog(): HTMLElement {
  const dialog = openNoticeDialog()
  if (dialog === null) throw new Error('窓が出ていない')
  return dialog
}

describe('窓を出すとき', () => {
  it('2027年の青色申告の帳簿を作った直後に、見本の文言の窓を出し、フォーカスを窓の中に移す', async () => {
    await createAndOpen({ filing: 'blue', year: 2027 })

    const dialog = requireDialog()
    expect(dialog.getAttribute('role')).toBe('alertdialog')
    const labelledBy = dialog.getAttribute('aria-labelledby')
    expect(labelledBy).not.toBeNull()
    expect(compact(document.getElementById(labelledBy ?? '')?.textContent ?? '')).toBe(compact(TITLE))
    expect(compact(dialog.textContent ?? '')).toContain(compact(BODY))
    const buttons = [...dialog.querySelectorAll('button')].map((item) => compact(item.textContent ?? ''))
    expect(buttons).toEqual([USAGE_LINK, 'あとで作る', '書類を作る'])
    // 開いたときのフォーカスは、リンクではなく「あとで作る」に置く
    expect(compact(document.activeElement?.textContent ?? '')).toBe('あとで作る')
  })

  it('2026年の帳簿でも、同じ文言で出す', async () => {
    await createAndOpen({ filing: 'blue', year: 2026 })

    const text = compact(requireDialog().textContent ?? '')
    expect(text).toContain(compact('2026年の帳簿を作りました'))
    expect(text).toContain(compact(BODY))
  })

  it('窓の見出しの年は、作った年度', async () => {
    await createAndOpen({ filing: 'blue', year: 2030 })

    expect(compact(requireDialog().textContent ?? '')).toContain(compact('2030年の帳簿を作りました'))
  })

  it('窓は <dialog> の showModal で開く（背景の画面を操作できないようにする）', async () => {
    const showModal = vi.spyOn(HTMLDialogElement.prototype, 'showModal')

    await createAndOpen({ filing: 'blue', year: 2027 })

    expect(requireDialog().tagName).toBe('DIALOG')
    expect(showModal).toHaveBeenCalledTimes(1)
  })

  it('窓の後ろには、作った帳簿の出納帳が開いている', async () => {
    const { wrapper } = await createAndOpen({ filing: 'blue', year: 2027 })

    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
  })
})

describe('窓のボタン', () => {
  it('「書類を作る」を押すと、窓を閉じて、事務手続の書類の画面へ移る', async () => {
    const { wrapper } = await createAndOpen({ filing: 'blue', year: 2027 })

    await clickInDialog(requireDialog(), '書類を作る')

    expect(openNoticeDialog()).toBeNull()
    expect(textOf(wrapper.get('main').get('h1'))).toBe(PAGE_NAME)
    expect(
      wrapper
        .get('nav')
        .findAll('[aria-current="page"]')
        .map((item) => textOf(item)),
    ).toEqual([PAGE_NAME])
  })

  it('リンクを押すと、窓を閉じて、使い方の「青色申告特別控除を受けるためには」を開く', async () => {
    const { wrapper } = await createAndOpen({ filing: 'blue', year: 2027 })

    await clickInDialog(requireDialog(), USAGE_LINK)

    expect(openNoticeDialog()).toBeNull()
    expect(textOf(wrapper.get('main').get('h1'))).toBe('使い方')
    expect(textOf(wrapper.get('main article h2'))).toBe(USAGE_LINK)
  })

  it('「あとで作る」を押すと、窓を閉じて、出納帳のまま', async () => {
    const { wrapper } = await createAndOpen({ filing: 'blue', year: 2027 })

    await clickInDialog(requireDialog(), 'あとで作る')

    expect(openNoticeDialog()).toBeNull()
    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
  })

  it('閉じると、開く前にフォーカスがあった要素へフォーカスを戻す', async () => {
    // 翌年の帳簿を作る画面から呼ぶ形（帳簿を開いた画面で、ボタンにフォーカスがある）
    const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: 2027 }])
    const { wrapper, session } = await mountApp(storage, NOW)
    await session.openBook(yearFolderOf(OFFICE, 2027))
    await flushPromises()
    const before = clickableByName(wrapper.get('nav'), '摘要').element as HTMLElement
    before.focus()
    expect(document.activeElement).toBe(before)

    session.notifyMissingProcedureIfNeeded()
    await flushPromises()
    const dialog = requireDialog()
    expect(dialog.contains(document.activeElement)).toBe(true)

    await clickInDialog(dialog, 'あとで作る')

    expect(openNoticeDialog()).toBeNull()
    expect(document.activeElement).toBe(before)
  })
})

// 窓を出している間は、背景の画面を操作できない。window で受ける command + F（仕訳の検索を開くキー）も同じ
describe('窓を出している間の command + F', () => {
  function stepDisabled(wrapper: VueWrapper, name: '戻る' | '進む'): boolean {
    return wrapper.get('header').get<HTMLButtonElement>(`button[aria-label="${name}"]`).element.disabled
  }

  it('窓は出たままで、後ろの画面は出納帳のまま、「戻る」「進む」も押せないまま', async () => {
    const { wrapper } = await createAndOpen({ filing: 'blue', year: 2027 })
    expect(requireDialog().contains(document.activeElement)).toBe(true)
    expect([stepDisabled(wrapper, '戻る'), stepDisabled(wrapper, '進む')]).toEqual([true, true])

    await press('f', { metaKey: true })

    expect(openNoticeDialog()).not.toBeNull()
    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
    expect([stepDisabled(wrapper, '戻る'), stepDisabled(wrapper, '進む')]).toEqual([true, true])
  })

  it('そのあと「あとで作る」を押すと、窓を閉じて、出納帳のまま', async () => {
    const { wrapper } = await createAndOpen({ filing: 'blue', year: 2027 })
    await press('f', { metaKey: true })

    await clickInDialog(requireDialog(), 'あとで作る')

    expect(openNoticeDialog()).toBeNull()
    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
  })

  it('窓を閉じたあとは、検索の画面が出て、検索する言葉の欄にフォーカスがある', async () => {
    const { wrapper } = await createAndOpen({ filing: 'blue', year: 2027 })
    await clickInDialog(requireDialog(), 'あとで作る')

    await press('f', { metaKey: true })

    expect(textOf(wrapper.get('main').get('h1'))).toBe('仕訳を検索')
    const queryField = [...wrapper.get('main').element.querySelectorAll('label')].find(
      (item) => compact(item.textContent ?? '') === compact('検索する言葉'),
    )?.control
    expect(queryField).toBeInstanceOf(HTMLInputElement)
    expect(document.activeElement).toBe(queryField)
  })
})

// はじめの画面の作成フォームから帳簿を作ったとき。窓を開く前にフォーカスがあった「作る」のボタンは、帳簿を開くと無くなる
describe('作成フォームから作った帳簿で、窓を閉じたあとのフォーカス', () => {
  async function createFromForm() {
    const mounted = await mountApp(createTestStorage(), NOW)
    await click(clickableByName(mounted.wrapper, '＋ 新しい帳簿を作る'))
    const form = mounted.wrapper.get('form')
    const nameInput = form.findAll('input[type="text"]')[0]
    await nameInput.setValue(OFFICE)
    const yearInput = form.findAll('input[type="text"]')[1]
    await yearInput.setValue('2027')
    const create = clickableByName(mounted.wrapper, '作る')
    ;(create.element as HTMLElement).focus()
    await click(create)
    await flushPromises()
    requireDialog()
    return mounted
  }

  // 帳簿の画面（App の中）の、押せるボタンか入力欄にフォーカスがある
  function expectFocusInBook(wrapper: VueWrapper): void {
    const active = document.activeElement
    expect(active).not.toBeNull()
    expect(active).not.toBe(document.body)
    expect(wrapper.element.contains(active)).toBe(true)
    expect(active?.matches('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href]')).toBe(true)
  }

  it('「あとで作る」で閉じると、フォーカスは帳簿の画面の中にある', async () => {
    const { wrapper } = await createFromForm()

    await clickInDialog(requireDialog(), 'あとで作る')

    expect(openNoticeDialog()).toBeNull()
    expectFocusInBook(wrapper)
  })

  it('esc で閉じると（窓の close）、フォーカスは帳簿の画面の中にある', async () => {
    const { wrapper } = await createFromForm()

    ;(requireDialog() as HTMLDialogElement).close()
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
    expectFocusInBook(wrapper)
  })

  it('「書類を作る」で閉じると、事務手続の書類の画面へ移り、フォーカスは帳簿の画面の中にある', async () => {
    const { wrapper } = await createFromForm()

    await clickInDialog(requireDialog(), '書類を作る')

    expect(openNoticeDialog()).toBeNull()
    expect(textOf(wrapper.get('main').get('h1'))).toBe(PAGE_NAME)
    expectFocusInBook(wrapper)
  })
})

describe('窓を出さないとき', () => {
  it('白色申告の帳簿を作ったとき', async () => {
    await createAndOpen({ filing: 'white', year: 2027 })

    expect(openNoticeDialog()).toBeNull()
  })

  it('前の年の書類を引き継いで書類があるとき（翌年の帳簿を作る画面から呼ぶ判定）', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: 2027 }])
    await writeProcedures(storage, yearFolderOf(OFFICE, 2027), [
      { from: '2027-01-01', operator: '架空 太郎', deadline: '取引の翌月末まで', location: '事務所のパソコン', other: '' },
    ])
    const { session } = await mountApp(storage, NOW)
    await session.openBook(yearFolderOf(OFFICE, 2027))
    await flushPromises()

    session.notifyMissingProcedureIfNeeded()
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
  })

  it('作った帳簿を同じセッションで開き直したとき（「あとで作る」で閉じたあと）', async () => {
    const { session, folder } = await createAndOpen({ filing: 'blue', year: 2027 })
    await clickInDialog(requireDialog(), 'あとで作る')

    await session.openBook(folder)
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
  })

  it('窓を出したまま、帳簿を開き直したとき', async () => {
    const { session, folder } = await createAndOpen({ filing: 'blue', year: 2027 })
    requireDialog()

    await session.openBook(folder)
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
  })

  it('アプリを起動し直して、同じ帳簿を開いたとき', async () => {
    const { storage, wrapper } = await createAndOpen({ filing: 'blue', year: 2027 })
    wrapper.unmount()

    const { session } = await mountApp(storage, NOW)
    await session.openBook(yearFolderOf(OFFICE, 2027))
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
  })

  it('既にある帳簿を開いたとき', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE, filing: 'blue', year: 2027 }])
    const { session } = await mountApp(storage, NOW)

    await session.openBook(yearFolderOf(OFFICE, 2027))
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
  })
})
