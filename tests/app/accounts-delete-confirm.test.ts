// @vitest-environment happy-dom
import { DOMWrapper, enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'
import { press } from './cashbookInput'
import { cancelDelete, confirmDelete, dialogButtonNames, dialogTitle, expectDeleteDialogForm, focusedButtonName, requireDeleteDialog, DELETE_DESCRIPTION } from './deleteConfirm'
import { click, clickableByName, compact, mountApp, storageWithLedgers } from './mountApp'
import { openNoticeDialog } from './procedures'
import { TEST_YEAR, yearFolderOf } from './support'

enableAutoUnmount(afterEach)

// Issue 旧#30、要件定義.md 4章・5.8・5.10。勘定科目・補助科目の「削除」で出す確認の窓。
// Issue 旧#72 の15: 開始残高が0円でも窓を出す。説明は、開始残高で分ける（0円でないものは履歴に残ること、0円のものは ⌘Z で戻せること）。
const UNDOABLE_DESCRIPTION = '削除しても、⌘Z で戻せます。'
const NOW = () => new Date('2026-05-20T09:30:00+09:00')
const OFFICE = '架空の事業所'
const OTHER_OFFICE = '架空の別の事業所'
const FOLDER = yearFolderOf(OFFICE, TEST_YEAR)
const OTHER_FOLDER = yearFolderOf(OTHER_OFFICE, TEST_YEAR)
const YEAR_FILE = `${TEST_YEAR}.json`

async function mountAccountsPage() {
  const storage = await storageWithLedgers([
    { name: OFFICE, filing: 'blue', year: TEST_YEAR },
    { name: OTHER_OFFICE, filing: 'blue', year: TEST_YEAR },
  ])
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(FOLDER)
  await flushPromises()
  await click(clickableByName(mounted.wrapper.get('nav'), '勘定科目・補助科目'))
  // 最初から入っている勘定科目は削除できないので、消すための勘定科目を足す
  mounted.store.changeAccounts({ type: 'addAccount', category: 'cash', name: '架空の積立', kana: 'TSUMITATE', opening: 0, formLine: null })
  await flushPromises()
  return { storage, ...mounted }
}

function main(wrapper: VueWrapper) {
  return wrapper.get('main')
}

// 表の行。3番目の欄（名前の欄）の文字が、ちょうどその名前の行
function rowOf(wrapper: VueWrapper, name: string): DOMWrapper<Element> {
  const found = main(wrapper)
    .findAll('.r')
    .filter((row) => compact(row.element.children[2]?.textContent ?? '') === compact(name))
  if (found.length !== 1) throw new Error(`「${name}」の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

// 勘定科目の行を選ぶ（貸借の欄を押す）。補助科目の行が出る
async function selectRow(wrapper: VueWrapper, name: string): Promise<void> {
  const cell = rowOf(wrapper, name).element.children[1]
  if (cell === undefined) throw new Error(`「${name}」の行に貸借の欄がない`)
  await click(new DOMWrapper(cell))
}

// 「削除」のボタン。読み上げ名は「<名前>を削除」で始まる
function deleteButton(wrapper: VueWrapper, label: string): DOMWrapper<HTMLButtonElement> {
  const found = main(wrapper)
    .findAll<HTMLButtonElement>('button')
    .filter((button) => (button.attributes('aria-label') ?? '').startsWith(`${label}を削除`))
  if (found.length !== 1) throw new Error(`「${label}を削除」のボタンが${found.length}個ある（1個のはず）`)
  return found[0]
}

function yearAccount(store: LedgerStore, name: string) {
  const found = store.year.value?.accounts.filter((account) => account.name === name) ?? []
  if (found.length !== 1) throw new Error(`その年の帳簿のファイルに「${name}」が${found.length}個ある（1個のはず）`)
  return found[0]
}

function hasAccount(store: LedgerStore, id: string): boolean {
  return store.year.value?.accounts.some((account) => account.id === id) ?? false
}

async function savedText(store: LedgerStore, storage: LedgerStorage, folder = FOLDER): Promise<string> {
  await store.flushSaves()
  await flushPromises()
  return storage.readText(folder, YEAR_FILE)
}

// 架空の積立に開始残高 30,000 を入れる
async function withSavingsOpening(store: LedgerStore): Promise<string> {
  const id = yearAccount(store, '架空の積立').id
  store.changeAccounts({ type: 'setOpening', id, opening: 30000 })
  await flushPromises()
  return id
}

// 普通預金の開始残高を 800,000 にして、開始残高 800,000 の補助科目 A銀行 を足し、普通預金の行を選ぶ
async function withBankSub(wrapper: VueWrapper, store: LedgerStore): Promise<string> {
  store.changeAccounts({ type: 'setOpening', id: yearAccount(store, '普通預金').id, opening: 800000 })
  store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: 'A銀行', kana: 'AGINKOU', opening: 800000 })
  await flushPromises()
  await selectRow(wrapper, '普通預金')
  const sub = yearAccount(store, '普通預金').subAccounts.find((item) => item.name === 'A銀行')
  if (sub === undefined) throw new Error('A銀行を足せなかった')
  return sub.id
}

describe('開始残高のある勘定科目を消すとき', () => {
  it('「削除」で窓が出る。窓は Issue の形で、見出しは「「<名前>」を削除しますか？」。フォーカスは窓の中にあり、勘定科目はまだ帳簿にある', async () => {
    const { wrapper, store, storage } = await mountAccountsPage()
    const id = await withSavingsOpening(store)
    const before = await savedText(store, storage)

    await click(deleteButton(wrapper, '架空の積立'))

    const dialog = requireDeleteDialog()
    expectDeleteDialogForm(dialog, '「架空の積立」を削除しますか？')
    expect(dialog.contains(document.activeElement)).toBe(true)
    expect(await savedText(store, storage)).toBe(before)
    expect(hasAccount(store, id)).toBe(true)
  })

  it('窓の「削除」で勘定科目が消え、開始残高の変更が履歴に残る。command + Z で戻り、shift + command + Z でもう一度消える', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const id = await withSavingsOpening(store)
    await click(deleteButton(wrapper, '架空の積立'))

    await confirmDelete()

    expect(openNoticeDialog()).toBeNull()
    expect(hasAccount(store, id)).toBe(false)
    expect(store.year.value?.history.at(-1)).toMatchObject({ target: 'opening', action: 'edit', cause: 'input', id, before: { opening: 30000 }, after: { opening: 0 } })

    await press('z', { metaKey: true })
    expect(yearAccount(store, '架空の積立')).toMatchObject({ id, opening: 30000 })
    expect(store.year.value?.history.at(-1)).toMatchObject({ target: 'opening', cause: 'undo', id })

    await press('Z', { metaKey: true, shiftKey: true })
    expect(hasAccount(store, id)).toBe(false)
    expect(store.year.value?.history.at(-1)).toMatchObject({ target: 'opening', cause: 'redo', id })
  })

  it('「やめる」で窓が閉じ、帳簿は変わらない', async () => {
    const { wrapper, store, storage } = await mountAccountsPage()
    const id = await withSavingsOpening(store)
    const before = await savedText(store, storage)
    await click(deleteButton(wrapper, '架空の積立'))

    await cancelDelete()

    expect(openNoticeDialog()).toBeNull()
    expect(await savedText(store, storage)).toBe(before)
    expect(yearAccount(store, '架空の積立')).toMatchObject({ id, opening: 30000 })
  })

  // 取り消しのキーは画面ごとに受けているので、部品のテストとは別に、画面ごとに確かめる
  it('窓が出ている間に command + Z を押しても、取り消しは動かず、窓も出たまま', async () => {
    const { wrapper, store, storage } = await mountAccountsPage()
    // 開始残高を入れたことが、取り消せる変更になっている
    await withSavingsOpening(store)
    const before = await savedText(store, storage)
    await click(deleteButton(wrapper, '架空の積立'))
    requireDeleteDialog()

    await press('z', { metaKey: true })

    requireDeleteDialog()
    expect(await savedText(store, storage)).toBe(before)
    expect(yearAccount(store, '架空の積立').opening).toBe(30000)
  })
})

describe('開始残高のある補助科目を消すとき', () => {
  it('「削除」で窓が出る。見出しは補助科目の名前を「」で囲んだもので、補助科目はまだ帳簿にある', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const subId = await withBankSub(wrapper, store)

    await click(deleteButton(wrapper, '普通預金の補助科目A銀行'))

    const dialog = requireDeleteDialog()
    // 補助科目のときの <名前> の書き方は Issue に無い（人に確かめている）。「A銀行」を含む「「…」を削除しますか？」であることだけを確かめる
    expect(dialogTitle(dialog)).toMatch(/^「.*A銀行」を削除しますか？$/)
    expect(compact(dialog.textContent ?? '')).toContain(compact(DELETE_DESCRIPTION))
    expect(dialogButtonNames(dialog)).toEqual(['やめる', '削除'])
    expect(yearAccount(store, '普通預金').subAccounts.some((sub) => sub.id === subId)).toBe(true)
  })

  it('窓の「削除」で補助科目が消え、開始残高の変更が補助科目の ID で履歴に残る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const subId = await withBankSub(wrapper, store)
    await click(deleteButton(wrapper, '普通預金の補助科目A銀行'))

    await confirmDelete()

    expect(openNoticeDialog()).toBeNull()
    // 補助科目を消しても、勘定科目の開始残高は変わらない（Issue 旧#27）
    expect(yearAccount(store, '普通預金')).toMatchObject({ opening: 800000, subAccounts: [] })
    expect(store.year.value?.history.some((entry) => entry.target === 'opening' && entry.id === subId && entry.cause === 'input')).toBe(true)
  })

  it('「やめる」で窓が閉じ、補助科目も開始残高も変わらない', async () => {
    const { wrapper, store, storage } = await mountAccountsPage()
    const subId = await withBankSub(wrapper, store)
    const before = await savedText(store, storage)
    await click(deleteButton(wrapper, '普通預金の補助科目A銀行'))

    await cancelDelete()

    expect(openNoticeDialog()).toBeNull()
    expect(await savedText(store, storage)).toBe(before)
    expect(yearAccount(store, '普通預金')).toMatchObject({ opening: 800000, subAccounts: [{ id: subId, opening: 800000 }] })
  })
})

describe('開始残高が0円の勘定科目・補助科目を消すとき', () => {
  // 窓の説明（見出しとボタンを除いた文）に、その文があるか
  function hasDescription(dialog: HTMLElement, description: string): boolean {
    return compact(dialog.textContent ?? '').includes(compact(description))
  }

  // 開始残高が0円の補助科目 B銀行 を普通預金に足し、普通預金の行を選ぶ
  async function withZeroSub(wrapper: VueWrapper, store: LedgerStore): Promise<string> {
    store.changeAccounts({ type: 'addSubAccount', accountId: yearAccount(store, '普通預金').id, name: 'B銀行', kana: 'BGINKOU', opening: 0 })
    await flushPromises()
    await selectRow(wrapper, '普通預金')
    return yearAccount(store, '普通預金').subAccounts[0].id
  }

  it('勘定科目の「削除」で窓が出る。説明は「削除しても、⌘Z で戻せます。」で、履歴に残る削除の説明は出ない。勘定科目はまだ帳簿にある', async () => {
    const { wrapper, store, storage } = await mountAccountsPage()
    const id = yearAccount(store, '架空の積立').id
    const before = await savedText(store, storage)

    await click(deleteButton(wrapper, '架空の積立'))

    const dialog = requireDeleteDialog()
    expectDeleteDialogForm(dialog, '「架空の積立」を削除しますか？', UNDOABLE_DESCRIPTION)
    expect(hasDescription(dialog, DELETE_DESCRIPTION)).toBe(false)
    expect(focusedButtonName()).toBe('削除')
    expect(await savedText(store, storage)).toBe(before)
    expect(hasAccount(store, id)).toBe(true)
  })

  it('開始残高が0円でない勘定科目の窓には、「削除しても、⌘Z で戻せます。」は出ない', async () => {
    const { wrapper, store } = await mountAccountsPage()
    await withSavingsOpening(store)

    await click(deleteButton(wrapper, '架空の積立'))

    const dialog = requireDeleteDialog()
    expect(hasDescription(dialog, DELETE_DESCRIPTION)).toBe(true)
    expect(hasDescription(dialog, UNDOABLE_DESCRIPTION)).toBe(false)
  })

  it('勘定科目の窓の「やめる」で消えず、もう一度「削除」を押して窓の「削除」で消える。履歴には残らず、command + Z の1回で戻る', async () => {
    const { wrapper, store, storage } = await mountAccountsPage()
    const id = yearAccount(store, '架空の積立').id
    const before = await savedText(store, storage)

    await click(deleteButton(wrapper, '架空の積立'))
    await cancelDelete()

    expect(openNoticeDialog()).toBeNull()
    expect(await savedText(store, storage)).toBe(before)
    expect(hasAccount(store, id)).toBe(true)

    await click(deleteButton(wrapper, '架空の積立'))
    await confirmDelete()

    expect(openNoticeDialog()).toBeNull()
    expect(hasAccount(store, id)).toBe(false)
    expect(store.year.value?.history).toEqual([])

    await press('z', { metaKey: true })

    expect(yearAccount(store, '架空の積立')).toMatchObject({ id, opening: 0 })
  })

  it('補助科目の「削除」でも窓が出る。見出しは補助科目の名前を「」で囲んだもので、説明は「削除しても、⌘Z で戻せます。」', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const subId = await withZeroSub(wrapper, store)

    await click(deleteButton(wrapper, '普通預金の補助科目B銀行'))

    const dialog = requireDeleteDialog()
    expect(dialogTitle(dialog)).toMatch(/^「.*B銀行」を削除しますか？$/)
    expect(hasDescription(dialog, UNDOABLE_DESCRIPTION)).toBe(true)
    expect(hasDescription(dialog, DELETE_DESCRIPTION)).toBe(false)
    expect(dialogButtonNames(dialog)).toEqual(['やめる', '削除'])
    expect(focusedButtonName()).toBe('削除')
    expect(yearAccount(store, '普通預金').subAccounts.some((sub) => sub.id === subId)).toBe(true)
  })

  it('補助科目の窓の「やめる」で消えず、もう一度「削除」を押して窓の「削除」で消える。履歴には残らず、command + Z の1回で戻る', async () => {
    const { wrapper, store } = await mountAccountsPage()
    const subId = await withZeroSub(wrapper, store)

    await click(deleteButton(wrapper, '普通預金の補助科目B銀行'))
    await cancelDelete()

    expect(openNoticeDialog()).toBeNull()
    expect(yearAccount(store, '普通預金').subAccounts.map((sub) => sub.id)).toEqual([subId])

    await click(deleteButton(wrapper, '普通預金の補助科目B銀行'))
    await confirmDelete()

    expect(openNoticeDialog()).toBeNull()
    expect(yearAccount(store, '普通預金').subAccounts).toEqual([])
    expect(store.year.value?.history).toEqual([])

    await press('z', { metaKey: true })

    expect(yearAccount(store, '普通預金').subAccounts).toMatchObject([{ id: subId, name: 'B銀行', opening: 0 }])
  })
})

describe('窓を出したまま帳簿が変わったとき', () => {
  it('同じ帳簿を開き直すと、窓は消え、勘定科目は消えていない', async () => {
    const { wrapper, store, storage, session } = await mountAccountsPage()
    const id = await withSavingsOpening(store)
    const before = await savedText(store, storage)
    await click(deleteButton(wrapper, '架空の積立'))
    requireDeleteDialog()

    await session.openBook(FOLDER)
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
    expect(await savedText(store, storage)).toBe(before)
    expect(hasAccount(store, id)).toBe(true)
  })

  it('別の帳簿に切り替えると、窓は消え、前の帳簿から何も消えていない', async () => {
    const { wrapper, store, storage, session } = await mountAccountsPage()
    await withSavingsOpening(store)
    const before = await savedText(store, storage)
    await click(deleteButton(wrapper, '架空の積立'))
    requireDeleteDialog()

    await session.openBook(OTHER_FOLDER)
    await flushPromises()

    expect(openNoticeDialog()).toBeNull()
    await store.flushSaves()
    expect(await storage.readText(FOLDER, YEAR_FILE)).toBe(before)
  })
})
