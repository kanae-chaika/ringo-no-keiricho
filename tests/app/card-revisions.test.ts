// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ACCOUNT, BOOK_CARD_ID, SAMPLE_DEVICE_ID, SAMPLE_YEAR, SUB_ACCOUNT, createSampleYear } from '../fixtures/sampleBook'
import { cardRows, focusNewCardRow, leaveCardTable, payFromRadio, planOf, settingCardList, settingField, settingForm, summaryOf } from './cardPage'
import { press, settle, typeText } from './cashbookInput'
import { click, clickableByName, compact, tabs, textOf } from './mountApp'
import { closeSampleYear, readOffice } from './transferLedger'
import { mountSampleBook, openPage } from './transferPage'
import { OFFICE_FILE, deferred, yearFileOf } from './yearsPage'
import type { LedgerStorage } from '../../src/storage/types'
import type { LedgerStore } from '../../src/stores/ledger'

enableAutoUnmount(afterEach)
afterEach(() => vi.restoreAllMocks())

const original = yearFileOf(SAMPLE_YEAR)
const privateLabel = '帳簿にない口座（個人の口座）'

async function openRevision() {
  const mounted = await mountSampleBook({ editYear: closeSampleYear })
  const { store, folder } = mounted
  const revision = await store.createRevision()
  if (!revision.ok) throw new Error('修正版を作れなかった')
  expect((await store.openLedger(folder, revision.fileName)).ok).toBe(true)
  await settle(store)
  return mounted
}

// 種類の選択欄のまわりと、「このカードを削除」のまわりに出る文字
function payFromAreaText(wrapper: VueWrapper): string {
  return compact(settingForm(wrapper).get('[role="radiogroup"]').element.parentElement?.textContent ?? '')
}
function removeAreaText(wrapper: VueWrapper): string {
  return compact(clickableByName(settingForm(wrapper), 'このカードを削除').element.parentElement?.textContent ?? '')
}

describe('確定した元の年度で修正版の口座を表示する', () => {
  it.each([
    ['カード', '勘定科目', '新口座'],
    ['カード', '補助科目', '普通預金/C銀行'],
    ['カード', '既存の補助科目', '普通預金/A銀行'],
    ['カードの設定', '勘定科目', '新口座'],
    ['カードの設定', '補助科目', '普通預金/C銀行'],
    ['カードの設定', '既存の補助科目', '普通預金/A銀行'],
  ])('%sの%sは年度の名前を優先し、不足分を設定から補う', async (page, kind, expected) => {
    const { store, storage, folder, wrapper, session } = await openRevision()
    let accountId: string
    let subAccountId: string | null = null
    if (kind === '勘定科目') {
      expect(store.changeAccounts({ type: 'addAccount', category: 'cash', name: '新口座', kana: 'SHIN', opening: 0, formLine: null }).ok).toBe(true)
      const account = store.year.value?.accounts.find((a) => a.name === '新口座')
      if (!account) throw new Error('新口座がない')
      accountId = account.id
    } else if (kind === '既存の補助科目') {
      accountId = ACCOUNT.ordinaryDeposit
      subAccountId = SUB_ACCOUNT.bankA
      expect(store.changeAccounts({ type: 'rename', id: subAccountId, name: '変更後の銀行' }).ok).toBe(true)
    } else {
      accountId = ACCOUNT.ordinaryDeposit
      expect(store.changeAccounts({ type: 'rename', id: accountId, name: '修正版の預金' }).ok).toBe(true)
      expect(store.changeAccounts({ type: 'addSubAccount', accountId, name: 'C銀行', kana: 'C', opening: 0 }).ok).toBe(true)
      const sub = store.year.value?.accounts.find((a) => a.id === accountId)?.subAccounts.find((s) => s.name === 'C銀行')
      if (!sub) throw new Error('C銀行がない')
      subAccountId = sub.id
    }
    expect(store.changeCards({
      type: 'update', id: BOOK_CARD_ID,
      values: { name: 'Aカード', payFrom: { type: 'book', accountId, subAccountId }, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' },
    }).ok).toBe(true)
    await settle(store)
    const before = await storage.readText(folder, original)
    expect((await store.openLedger(folder, original)).ok).toBe(true)
    await settle(store)

    // 描画の例外で Vue の後片付けまで失敗すると、後続の画面にも影響が残る。
    const errors: unknown[] = []
    wrapper.vm.$.appContext.config.errorHandler = (error) => errors.push(error)
    if (page === 'カード') {
      await openPage(wrapper, 'カード')
      expect(errors).toEqual([])
      expect(textOf(wrapper.get('main .setting-line'))).toContain(`引き落とし口座${expected}`)
      expect(textOf(planOf(wrapper))).toContain(`出納帳（${expected}）`)
      expect(cardRows(wrapper)).toHaveLength(1)
    } else {
      session.openCardSetting({ cardId: BOOK_CARD_ID, isAdding: false })
      await nextTick()
      await flushPromises()
      expect(errors).toEqual([])
      expect(settingCardList(wrapper)).toContain(`Aカード${expected}`)
      // 補助科目のある口座は、勘定科目と補助科目の2つのプルダウンに分かれる
      const labels = expected.includes('/') ? ['引き落とし口座の勘定科目', '引き落とし口座の補助科目'] : ['引き落とし口座の勘定科目']
      const names = labels.map((label) => {
        const select = settingField<HTMLSelectElement>(wrapper, label)
        expect(select.element.disabled).toBe(true)
        const selected = select.findAll('option').find((item) => item.element.value === select.element.value)
        return selected && compact(selected.text())
      })
      expect(names.join('/')).toBe(expected)
    }
    await settle(store)
    expect(store.year.value).toEqual(JSON.parse(before))
    expect(await storage.readText(folder, original)).toBe(before)
  })
})

describe('確定した元の年度で、修正版で足したカードを表示する', () => {
  it('修正版で足した口座のカードを選んでも、カードの画面に口座の名前と未払いの残高0円が出て、その年の帳簿のファイルは変わらない', async () => {
    const { store, storage, folder, wrapper, session } = await openRevision()
    expect(store.changeAccounts({ type: 'addAccount', category: 'cash', name: '新口座', kana: 'SHIN', opening: 0, formLine: null }).ok).toBe(true)
    const account = store.year.value?.accounts.find((a) => a.name === '新口座')
    if (!account) throw new Error('新口座がない')
    const added = store.changeCards({
      type: 'add',
      values: { name: 'Zカード', payFrom: { type: 'book', accountId: account.id, subAccountId: null }, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' },
    })
    if (!added.ok) throw new Error('カードを足せなかった')
    await settle(store)
    const before = await storage.readText(folder, original)
    expect((await store.openLedger(folder, original)).ok).toBe(true)
    await settle(store)
    const errors: unknown[] = []
    wrapper.vm.$.appContext.config.errorHandler = (error) => errors.push(error)

    session.showCard(added.addedCardId)
    await nextTick()
    await flushPromises()

    expect(errors).toEqual([])
    expect(textOf(wrapper.get('main .setting-line'))).toContain('引き落とし口座新口座')
    expect(Object.entries(summaryOf(wrapper)).find(([name]) => name.startsWith('未払い'))?.[1]).toMatch(/^0/)
    await settle(store)
    expect(await storage.readText(folder, original)).toBe(before)
  })
})

describe('別ファイルのカード利用を調べる', () => {
  it('元の年度だけで使うカードは修正版で削除も口座種類の変更もできず、理由が出る', async () => {
    const { store, wrapper } = await openRevision()
    const use = store.year.value?.cardUses.find((item) => item.cardId === BOOK_CARD_ID)
    if (!use) throw new Error('Aカードの利用がない')
    store.deleteCardUse(use.id)
    await settle(store)
    expect(store.year.value?.cardUses.some((item) => item.cardId === BOOK_CARD_ID)).toBe(false)
    expect(store.year.value?.vouchers.some((v) => v.kind === 'cardPayment' && v.origin.cardId === BOOK_CARD_ID)).toBe(false)

    await openPage(wrapper, 'カード')
    await click(clickableByName(wrapper.get('main'), 'カードの設定'))

    const form = settingForm(wrapper)
    expect(form.attributes('aria-label')).toBe('Aカードの設定')
    expect(clickableByName(form, 'このカードを削除').attributes('disabled')).toBeDefined()
    expect(textOf(form)).toContain('仕訳で使っているカードは削除できません。')
    expect(payFromRadio(wrapper, privateLabel).element.disabled).toBe(true)
    expect(payFromRadio(wrapper, '帳簿にある口座（事業用）').element.checked).toBe(true)
    expect(textOf(form)).toContain('利用を入れたカードは、帳簿にある口座と帳簿にない口座を切り替えられません。')
  })

  it.each(['フォルダが利用不可', '一覧取得失敗', '読込失敗', '検査失敗'])('%sなら削除と種類変更を止め、理由を出し、名前の変更は保存できる', async (failure) => {
    const { store, storage, folder, wrapper } = await mountSampleBook()
    const use = store.year.value?.cardUses.find((item) => item.cardId === BOOK_CARD_ID)
    if (!use) throw new Error('Aカードの利用がない')
    store.deleteCardUse(use.id)
    await settle(store)
    await openPage(wrapper, 'カード')
    const revision = '2024-r1.json'
    if (failure === '検査失敗' || failure === '読込失敗') await storage.saveText(folder, revision, '{}', SAMPLE_DEVICE_ID)
    if (failure === 'フォルダが利用不可') vi.spyOn(storage, 'isYearFolderAvailable').mockResolvedValueOnce(false)
    if (failure === '一覧取得失敗') vi.spyOn(storage, 'listDir').mockRejectedValueOnce(new Error('一覧取得失敗'))
    const pending = deferred()
    if (failure === '読込失敗') {
      const read = storage.readText.bind(storage)
      vi.spyOn(storage, 'readText').mockImplementation(async (dir, path) => {
        if (path === revision) {
          await pending.promise
          throw new Error('読込失敗')
        }
        return read(dir, path)
      })
    }

    await click(clickableByName(wrapper.get('main'), 'カードの設定'))

    const form = settingForm(wrapper)
    if (failure === '読込失敗') {
      expect.soft(clickableByName(form, 'このカードを削除').attributes('disabled')).toBeDefined()
      expect.soft(payFromRadio(wrapper, privateLabel).element.disabled).toBe(true)
      pending.release()
      await flushPromises()
    }
    expect.soft(clickableByName(form, 'このカードを削除').attributes('disabled')).toBeDefined()
    expect.soft(payFromRadio(wrapper, privateLabel).element.disabled).toBe(true)
    expect.soft(payFromAreaText(wrapper)).toMatch(/読めない.*切り替えられません/)
    expect.soft(removeAreaText(wrapper)).toMatch(/読めない.*削除できません/)
    await settingField<HTMLInputElement>(wrapper, 'カードの名前').setValue('名前変更')
    await form.trigger('submit')
    await settle(store)
    expect((await readOffice(storage, folder)).cards.find((card) => card.id === BOOK_CARD_ID)).toMatchObject({ name: '名前変更', payFrom: { type: 'book' } })
    await payFromRadio(wrapper, privateLabel).trigger('click')
    await form.trigger('submit')
    await settle(store)
    expect.soft(store.office.value?.cards.find((card) => card.id === BOOK_CARD_ID)?.payFrom.type).toBe('book')
    await click(clickableByName(form, 'このカードを削除'))
    await settle(store)
    expect((await readOffice(storage, folder)).cards.find((card) => card.id === BOOK_CARD_ID)?.payFrom.type).toBe('book')
  })
})

const REVISION = '2024-r1.json'

// 開いている年度では A カードを使っていない帳簿。writeSibling は、A カードを使う修正版を、別の端末が保存したことにする
async function mountUnused() {
  const mounted = await mountSampleBook()
  const { store, storage, folder } = mounted
  const usedYear = JSON.parse(await storage.readText(folder, original))
  const use = store.year.value?.cardUses.find((item) => item.cardId === BOOK_CARD_ID)
  if (!use) throw new Error('Aカードの利用がない')
  store.deleteCardUse(use.id)
  await settle(store)
  const writeSibling = () => storage.saveText(folder, REVISION, JSON.stringify({ ...usedYear, revisionOf: original }), SAMPLE_DEVICE_ID)
  const breakSibling = () => storage.saveText(folder, REVISION, '{}', SAMPLE_DEVICE_ID)
  return { ...mounted, writeSibling, breakSibling }
}

const cardOnDisk = async (storage: LedgerStorage, folder: string) => (await readOffice(storage, folder)).cards.find((card) => card.id === BOOK_CARD_ID)

async function openSetting(wrapper: VueWrapper): Promise<void> {
  await openPage(wrapper, 'カード')
  await click(clickableByName(wrapper.get('main'), 'カードの設定'))
  await flushPromises()
}

// 次に別ファイルを確かめる読込を、release を呼ぶまで待たせる
function holdNextSiblingRead(storage: LedgerStorage) {
  const pending = deferred()
  const listDir = storage.listDir.bind(storage)
  const spy = vi.spyOn(storage, 'listDir').mockImplementationOnce(async (dir) => {
    await pending.promise
    return listDir(dir)
  })
  return { release: pending.release, spy }
}

describe('設定の画面を開いたあとに、別ファイルの使用状況が変わる', () => {
  it('削除を押したときに読み直し、別ファイルが使い始めたカードは消さずに理由を出す', async () => {
    const { store, storage, folder, wrapper, writeSibling } = await mountUnused()
    await openSetting(wrapper)
    const button = clickableByName(settingForm(wrapper), 'このカードを削除')
    expect(button.attributes('disabled')).toBeUndefined()
    await writeSibling()

    await click(button)
    await flushPromises()
    await settle(store)

    expect(await cardOnDisk(storage, folder)).toMatchObject({ payFrom: { type: 'book' } })
    expect(store.office.value?.cards.some((card) => card.id === BOOK_CARD_ID)).toBe(true)
    expect(removeAreaText(wrapper)).toContain('仕訳で使っているカードは削除できません。')
  })

  it.each([
    ['使い始めた', /利用を入れたカードは/],
    ['読めなくなった', /読めない/],
  ])('種類を変えて保存を押したときに読み直し、別ファイルが%sカードの種類は変えずに理由を出す', async (state, reason) => {
    const { store, storage, folder, wrapper, writeSibling, breakSibling } = await mountUnused()
    await openSetting(wrapper)
    await payFromRadio(wrapper, privateLabel).setValue()
    if (state === '使い始めた') await writeSibling()
    else await breakSibling()

    await settingForm(wrapper).trigger('submit')
    await flushPromises()
    await settle(store)

    expect(await cardOnDisk(storage, folder)).toMatchObject({ payFrom: { type: 'book' } })
    expect(payFromAreaText(wrapper)).toMatch(reason)
    expect(textOf(settingForm(wrapper).get('.actions [role="alert"]'))).toMatch(reason)
  })

  it('別ファイルを確かめている間は変えず、使っていないと分かったら変える', async () => {
    const { store, storage, folder, wrapper } = await mountUnused()
    await openSetting(wrapper)
    await payFromRadio(wrapper, privateLabel).setValue()
    const pending = deferred()
    const listDir = storage.listDir.bind(storage)
    vi.spyOn(storage, 'listDir').mockImplementationOnce(async (dir) => {
      await pending.promise
      return listDir(dir)
    })

    await settingForm(wrapper).trigger('submit')
    await flushPromises()
    expect(store.office.value?.cards.find((card) => card.id === BOOK_CARD_ID)?.payFrom.type).toBe('book')

    pending.release()
    await flushPromises()
    await settle(store)
    expect(await cardOnDisk(storage, folder)).toMatchObject({ payFrom: { type: 'private' } })
  })

  it('確かめている間に打った値があれば、古い値では保存しない', async () => {
    const { store, storage, wrapper } = await mountUnused()
    await openSetting(wrapper)
    await payFromRadio(wrapper, privateLabel).setValue()
    const pending = deferred()
    const listDir = storage.listDir.bind(storage)
    vi.spyOn(storage, 'listDir').mockImplementationOnce(async (dir) => {
      await pending.promise
      return listDir(dir)
    })
    await settingForm(wrapper).trigger('submit')
    await settingField<HTMLInputElement>(wrapper, 'カードの名前').setValue('打ちかけ')

    pending.release()
    await flushPromises()
    await settle(store)
    expect(store.office.value?.cards.find((card) => card.id === BOOK_CARD_ID)).toMatchObject({ name: 'Aカード', payFrom: { type: 'book' } })
    expect(settingField<HTMLInputElement>(wrapper, 'カードの名前').element.value).toBe('打ちかけ')
  })

  it.each([
    ['使い始めた', true],
    ['使わなくなった', false],
  ])('設定の上書きのあと、別ファイルが%sことを、開いている設定の画面に反映する', async (_, isUsedAfter) => {
    const { store, storage, folder, wrapper, writeSibling } = await mountUnused()
    if (!isUsedAfter) await writeSibling()
    await openSetting(wrapper)
    expect(clickableByName(settingForm(wrapper), 'このカードを削除').attributes('disabled') === undefined).toBe(isUsedAfter)
    // 別の端末が、設定を先に保存し、修正版も保存した
    const office = await readOffice(storage, folder)
    await storage.saveText(folder, OFFICE_FILE, JSON.stringify({ ...office, revision: office.revision + 1, savedBy: 'd_bbbbbbbbbbbb' }), SAMPLE_DEVICE_ID)
    if (isUsedAfter) await writeSibling()
    else await storage.removeFile(folder, REVISION)
    await settingField<HTMLInputElement>(wrapper, 'カードの名前').setValue('名前変更')
    await settingForm(wrapper).trigger('submit')
    await settle(store)
    expect(store.hasSaveConflict.value).toBe(true)

    expect(await store.resolveConflictByOverwrite()).toBeNull()
    await flushPromises()

    expect(clickableByName(settingForm(wrapper), 'このカードを削除').attributes('disabled') !== undefined).toBe(isUsedAfter)
    expect(payFromRadio(wrapper, privateLabel).element.disabled).toBe(isUsedAfter)
    expect(await cardOnDisk(storage, folder)).toMatchObject({ name: '名前変更', payFrom: { type: 'book' } })
  })
})

describe('別ファイルを確かめている間に、設定の画面を離れる', () => {
  it('開き直して保存した名前と口座の種類を、離れる前の入力で上書きしない', async () => {
    const { store, storage, folder, wrapper } = await mountUnused()
    await openSetting(wrapper)
    await payFromRadio(wrapper, privateLabel).setValue()
    const { release, spy } = holdNextSiblingRead(storage)
    await settingForm(wrapper).trigger('submit')
    await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)

    await openSetting(wrapper)
    await settingField<HTMLInputElement>(wrapper, 'カードの名前').setValue('名前変更')
    await settingForm(wrapper).trigger('submit')
    await settle(store)
    expect(await cardOnDisk(storage, folder)).toMatchObject({ name: '名前変更', payFrom: { type: 'book' } })

    release()
    await flushPromises()
    await settle(store)
    expect(await cardOnDisk(storage, folder)).toMatchObject({ name: '名前変更', payFrom: { type: 'book' } })
  })

  it.each(['種類の変更', '削除'])('%sは、離れたあとに使っていないと分かっても、帳簿とファイルを変えない', async (kind) => {
    const { store, storage, folder, wrapper } = await mountUnused()
    await openSetting(wrapper)
    if (kind === '種類の変更') await payFromRadio(wrapper, privateLabel).setValue()
    const before = { office: store.office.value, year: store.year.value }
    const officeOnDisk = await readOffice(storage, folder)
    const { release, spy } = holdNextSiblingRead(storage)
    if (kind === '種類の変更') await settingForm(wrapper).trigger('submit')
    else await click(clickableByName(settingForm(wrapper), 'このカードを削除'))
    await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
    await openPage(wrapper, 'カード')

    release()
    await flushPromises()
    await settle(store)
    expect({ office: store.office.value, year: store.year.value }).toEqual(before)
    expect(await readOffice(storage, folder)).toEqual(officeOnDisk)
  })
})

describe('カードが消える・種類が変わる取り消しとやり直し', () => {
  const remove = (store: LedgerStore) => store.changeCards({ type: 'delete', id: BOOK_CARD_ID })
  const switchType = (store: LedgerStore) => store.changeCards({ type: 'update', id: BOOK_CARD_ID, values: { name: 'Aカード', payFrom: { type: 'private' } } })
  const cardOf = (store: LedgerStore) => store.office.value?.cards.find((card) => card.id === BOOK_CARD_ID)

  // 取り消し・やり直しの直前の状態にして、その操作を返す。どれも、適用すると帳簿にある口座の A カードが消えるか、種類が変わる
  async function prepare(store: LedgerStore, kind: string): Promise<'undo' | 'redo'> {
    if (kind === '削除のやり直し' || kind === '種類の変更のやり直し') {
      expect((kind === '削除のやり直し' ? remove(store) : switchType(store)).ok).toBe(true)
      await store.undo()
      return 'redo'
    }
    if (kind === '種類の変更の取り消し') {
      expect(switchType(store).ok).toBe(true)
      return 'undo'
    }
    throw new Error(kind)
  }

  it.each([
    ['確かめられれば、押した回数だけ取り消す', false, 0],
    ['確かめられなければ、続けて押した分もしない', true, 2],
  ])('カードを足した取り消しを、待つ間に続けて押したとき、%s', async (_, isBroken, addedCount) => {
    const { store, breakSibling } = await mountUnused()
    const count = store.office.value?.cards.length ?? 0
    for (const name of ['Pカード', 'Qカード']) expect(store.changeCards({ type: 'add', values: { name, payFrom: { type: 'private' } } }).ok).toBe(true)
    if (isBroken) await breakSibling()
    await Promise.all([store.undo(), store.undo()])
    expect(store.office.value?.cards.length).toBe(count + addedCount)
    expect(store.historyFailure.value !== null).toBe(isBroken)
  })

  it.each([
    ['削除のやり直し', 'カード', '使用中'],
    ['削除のやり直し', 'カードの設定', '確認不能'],
    ['種類の変更のやり直し', 'カード', '確認不能'],
    ['種類の変更のやり直し', 'カードの設定', '使用中'],
    ['種類の変更の取り消し', 'カード', '使用中'],
    ['種類の変更の取り消し', 'カードの設定', '確認不能'],
  ])('%sは、%sの画面で、別ファイルが%sなら断り、帳簿と履歴の位置を変えずに理由を出す。解消すれば適用できる', async (kind, page, state) => {
    const { store, storage, folder, wrapper, writeSibling, breakSibling } = await mountUnused()
    const action = await prepare(store, kind)
    await settle(store)
    if (page === 'カード') await openPage(wrapper, 'カード')
    else await openSetting(wrapper)
    if (state === '使用中') await writeSibling()
    else await breakSibling()
    const before = { office: store.office.value, year: store.year.value, canUndo: store.canUndo.value, canRedo: store.canRedo.value }

    await press('z', { metaKey: true, shiftKey: action === 'redo' })
    await flushPromises()
    await settle(store)

    expect({ office: store.office.value, year: store.year.value, canUndo: store.canUndo.value, canRedo: store.canRedo.value }).toEqual(before)
    const notice = wrapper.findAll('[role="status"]').map((item) => textOf(item)).join()
    expect(notice).toMatch(state === '使用中' ? /使っているカード「Aカード」/ : /読めず/)

    await storage.removeFile(folder, REVISION)
    const typeBefore = cardOf(store)?.payFrom.type
    await press('z', { metaKey: true, shiftKey: action === 'redo' })
    await flushPromises()
    await settle(store)
    expect(cardOf(store)?.payFrom.type).not.toBe(typeBefore)
    expect(store.canRedo.value).toBe(action === 'undo')
    expect(wrapper.findAll('[role="status"]').map((item) => textOf(item)).join()).not.toMatch(/使っているカード|読めず/)
  })

  it('足したカードを別ファイルが使い始めたら、追加の取り消しを断る', async () => {
    const { store, storage, folder } = await mountUnused()
    const payFrom = { type: 'book', accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA } as const
    const added = store.changeCards({ type: 'add', values: { name: 'Zカード', payFrom, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' } })
    if (!added.ok) throw new Error('カードを足せなかった')
    await settle(store)
    const draftUse = { ...createSampleYear().cardUses[0], cardId: added.addedCardId, draft: true, businessPercent: null }
    await storage.saveText(folder, REVISION, JSON.stringify({ ...store.year.value, revisionOf: original, cardUses: [draftUse] }), SAMPLE_DEVICE_ID)

    await store.undo()
    await settle(store)
    expect(store.office.value?.cards.map((card) => card.id)).toContain(added.addedCardId)
    expect(store.canUndo.value).toBe(true)

    await storage.removeFile(folder, REVISION)
    await store.undo()
    await settle(store)
    expect(store.office.value?.cards.map((card) => card.id)).not.toContain(added.addedCardId)
  })

  it('追加の取り消しを確かめている間に打った名前を、代わりに選ばれたカードに保存しない', async () => {
    const { store, storage, folder, wrapper, session } = await mountUnused()
    const payFrom = { type: 'book', accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA } as const
    const added = store.changeCards({ type: 'add', values: { name: 'Zカード', payFrom, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' } })
    if (!added.ok) throw new Error('カードを足せなかった')
    await settle(store)
    session.openCardSetting({ cardId: added.addedCardId, isAdding: false })
    await flushPromises()
    expect(settingForm(wrapper).attributes('aria-label')).toBe('Zカードの設定')
    const before = await cardOnDisk(storage, folder)
    const { release, spy } = holdNextSiblingRead(storage)
    await press('z', { metaKey: true })
    await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
    await settingField<HTMLInputElement>(wrapper, 'カードの名前').setValue('打ちかけ')

    release()
    await flushPromises()
    await settle(store)
    expect(store.office.value?.cards.map((card) => card.id)).not.toContain(added.addedCardId)
    expect(settingForm(wrapper).attributes('aria-label')).toBe('Aカードの設定')

    await settingForm(wrapper).trigger('submit')
    await settle(store)
    expect(await cardOnDisk(storage, folder)).toEqual(before)
    expect(settingField<HTMLInputElement>(wrapper, 'カードの名前').element.value).toBe('Aカード')
  })

  it.each([
    ['追加の取り消し', false],
    ['削除のやり直し', true],
  ])('%sを確かめている間に打った利用を、代わりに出たカードに保存しない', async (_name, isRedo) => {
    const { store, storage, wrapper, session } = await mountUnused()
    const payFrom = { type: 'book', accountId: ACCOUNT.ordinaryDeposit, subAccountId: SUB_ACCOUNT.bankA } as const
    const added = store.changeCards({ type: 'add', values: { name: 'Zカード', payFrom, closingDay: 31, payMonthOffset: 1, payDay: 27, holidayRule: 'next' } })
    if (!added.ok || added.addedCardId === null) throw new Error('カードを足せなかった')
    const addedCardId = added.addedCardId
    await settle(store)
    if (isRedo) {
      expect(store.changeCards({ type: 'delete', id: addedCardId }).ok).toBe(true)
      await settle(store)
      await store.undo()
      await settle(store)
    }
    session.showCard(addedCardId)
    await flushPromises()
    expect(tabs(wrapper).find((tab) => tab.attributes('aria-selected') === 'true')?.text()).toContain('Zカード')
    const cardUses = store.year.value?.cardUses
    const vouchers = store.year.value?.vouchers
    const { release, spy } = holdNextSiblingRead(storage)
    await press('z', { metaKey: true, shiftKey: isRedo })
    await flushPromises()
    expect(spy).toHaveBeenCalledTimes(1)
    await focusNewCardRow(wrapper)
    await typeText('11/20')

    release()
    await flushPromises()
    await settle(store)
    expect(store.office.value?.cards.map((card) => card.id)).not.toContain(addedCardId)

    await leaveCardTable(wrapper)
    await settle(store)
    expect(store.year.value?.cardUses).toEqual(cardUses)
    expect(store.year.value?.vouchers).toEqual(vouchers)
  })

  it('カードに関わらない取り消しとやり直しは、別ファイルを読めなくても適用する', async () => {
    const { store, breakSibling } = await mountUnused()
    expect(store.changeAccounts({ type: 'rename', id: ACCOUNT.ordinaryDeposit, name: '変更後の預金' }).ok).toBe(true)
    await settle(store)
    await breakSibling()
    const name = () => store.year.value?.accounts.find((account) => account.id === ACCOUNT.ordinaryDeposit)?.name

    store.undo()
    expect(name()).not.toBe('変更後の預金')
    store.redo()
    expect(name()).toBe('変更後の預金')
  })

  it('確かめている間に帳簿を変えたら、その取り消しを適用しない', async () => {
    const { store, storage } = await mountUnused()
    expect(switchType(store).ok).toBe(true)
    await settle(store)
    const pending = deferred()
    const listDir = storage.listDir.bind(storage)
    vi.spyOn(storage, 'listDir').mockImplementationOnce(async (dir) => {
      await pending.promise
      return listDir(dir)
    })
    const undoing = store.undo()
    expect(store.changeAccounts({ type: 'rename', id: ACCOUNT.ordinaryDeposit, name: '変更後の預金' }).ok).toBe(true)

    pending.release()
    await undoing
    await settle(store)
    expect(cardOf(store)?.payFrom.type).toBe('private')
    expect(store.year.value?.accounts.find((account) => account.id === ACCOUNT.ordinaryDeposit)?.name).toBe('変更後の預金')
  })
})
