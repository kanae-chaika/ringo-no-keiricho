import { describe, expect, it, vi } from 'vitest'
import type { DescriptionOperation } from '@core/ledger'
import type { Description, YearFile } from '@core/model'
import type { LedgerStore } from '../../src/stores/ledger'
import { closeSampleYear, readOffice, readYear, setupSampleLedger } from './transferLedger'

// 摘要の追加・変更・削除（store の changeDescriptions、保存形式.md 3.2、要件定義.md 5.8）。
// 摘要は office.json の descriptions だけにある。その年の帳簿のファイル（伝票・訂正・削除の履歴）は変えない。
// 見本の帳簿の摘要は「1月分」の1件で、出納帳の伝票（no1）の摘要も「1月分」。

const SAMPLE_DESCRIPTION: Description = { id: 't_5c1v8n3m7k2x', text: '1月分', kana: '1GATSU' }

function descriptionsOf(store: LedgerStore): Description[] {
  if (store.office.value === null) throw new Error('帳簿を開いていない')
  return store.office.value.descriptions
}

function yearOf(store: LedgerStore): YearFile {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return store.year.value
}

function voucherTexts(year: YearFile): string[] {
  return year.vouchers.flatMap((voucher) => voucher.lines.map((line) => line.text))
}

// 書いたファイル（バックアップを除く）
function savedFileNames(saveText: { mock: { calls: [string, string, ...unknown[]][] } }): string[] {
  return saveText.mock.calls.map(([, path]) => path).filter((path) => !path.startsWith('backups/'))
}

describe('摘要を足す', () => {
  it('office.json の descriptions の最後に、t_ と英数字12文字の ID を持つ1件が入る', async () => {
    const { storage, store, folder } = await setupSampleLedger()

    expect(store.changeDescriptions({ type: 'add', text: '架空の文房具', kana: 'BUNBOGU' })).toEqual({ ok: true })
    await store.flushSaves()

    const saved = (await readOffice(storage, folder)).descriptions
    expect(saved).toEqual([SAMPLE_DESCRIPTION, { id: expect.stringMatching(/^t_[0-9a-z]{12}$/), text: '架空の文房具', kana: 'BUNBOGU' }])
  })

  it('乱数が今ある摘要と同じ ID を作っても、ID は重ならず、元の摘要は変わらない', async () => {
    const existing: Description = { id: 't_aaaaaaaaaaaa', text: '架空の既存', kana: 'KIZON' }
    const { store, forceNextId } = await setupSampleLedger({ editOffice: (office) => ({ ...office, descriptions: [existing] }) })
    forceNextId('aaaaaaaaaaaa')

    store.changeDescriptions({ type: 'add', text: '架空の文房具', kana: 'BUNBOGU' })

    const descriptions = descriptionsOf(store)
    expect(descriptions).toHaveLength(2)
    expect(descriptions[0]).toEqual(existing)
    expect(descriptions[1].id).toMatch(/^t_[0-9a-z]{12}$/)
    expect(descriptions[1].id).not.toBe('t_aaaaaaaaaaaa')
  })
})

describe('摘要を変える・消す', () => {
  it('文字を変えても、ID と KANA は同じまま、伝票の摘要は変わらない', async () => {
    const { storage, store, folder } = await setupSampleLedger()
    const yearBefore = await readYear(storage, folder)

    expect(store.changeDescriptions({ type: 'setText', id: SAMPLE_DESCRIPTION.id, text: '架空の月分' })).toEqual({ ok: true })
    await store.flushSaves()

    expect((await readOffice(storage, folder)).descriptions).toEqual([{ ...SAMPLE_DESCRIPTION, text: '架空の月分' }])
    expect(voucherTexts(yearOf(store))).toContain('1月分')
    expect(await readYear(storage, folder)).toEqual(yearBefore)
  })

  it('KANA を変えると、その摘要の KANA だけが変わる', async () => {
    const { storage, store, folder } = await setupSampleLedger()

    store.changeDescriptions({ type: 'setKana', id: SAMPLE_DESCRIPTION.id, kana: 'ICHIGATSU' })
    await store.flushSaves()

    expect((await readOffice(storage, folder)).descriptions).toEqual([{ ...SAMPLE_DESCRIPTION, kana: 'ICHIGATSU' }])
  })

  it('伝票で使っている摘要も消せて、伝票の摘要は変わらない', async () => {
    const { storage, store, folder } = await setupSampleLedger()
    const textsBefore = voucherTexts(yearOf(store))

    expect(store.changeDescriptions({ type: 'delete', id: SAMPLE_DESCRIPTION.id })).toEqual({ ok: true })
    await store.flushSaves()

    expect((await readOffice(storage, folder)).descriptions).toEqual([])
    expect(voucherTexts(yearOf(store))).toEqual(textsBefore)
  })
})

describe('その年の帳簿のファイルを変えない', () => {
  it.each<[string, DescriptionOperation]>([
    ['足す', { type: 'add', text: '架空の文房具', kana: 'BUNBOGU' }],
    ['文字を変える', { type: 'setText', id: SAMPLE_DESCRIPTION.id, text: '架空の月分' }],
    ['KANA を変える', { type: 'setKana', id: SAMPLE_DESCRIPTION.id, kana: 'ICHIGATSU' }],
    ['消す', { type: 'delete', id: SAMPLE_DESCRIPTION.id }],
  ])('%sと、office.json だけを書き、その年の帳簿のファイルと訂正・削除の履歴は変わらない', async (_label, operation) => {
    const { storage, store, folder } = await setupSampleLedger()
    const yearBefore = yearOf(store)
    const saveText = vi.spyOn(storage, 'saveText')

    store.changeDescriptions(operation)
    await store.flushSaves()

    expect(savedFileNames(saveText)).toEqual(['office.json'])
    expect(yearOf(store).vouchers).toEqual(yearBefore.vouchers)
    expect(yearOf(store).history).toEqual(yearBefore.history)
  })
})

describe('取り消し・やり直し', () => {
  it.each<[string, DescriptionOperation]>([
    ['足す', { type: 'add', text: '架空の文房具', kana: 'BUNBOGU' }],
    ['文字を変える', { type: 'setText', id: SAMPLE_DESCRIPTION.id, text: '架空の月分' }],
    ['KANA を変える', { type: 'setKana', id: SAMPLE_DESCRIPTION.id, kana: 'ICHIGATSU' }],
    ['消す', { type: 'delete', id: SAMPLE_DESCRIPTION.id }],
  ])('%sのを、1回の取り消しで戻し、やり直すとまた入る', async (_label, operation) => {
    const { storage, store, folder } = await setupSampleLedger()
    store.changeDescriptions(operation)
    const changed = descriptionsOf(store)

    store.undo()
    await store.flushSaves()
    expect((await readOffice(storage, folder)).descriptions).toEqual([SAMPLE_DESCRIPTION])
    expect(store.canUndo.value).toBe(false)

    store.redo()
    await store.flushSaves()
    expect((await readOffice(storage, folder)).descriptions).toEqual(changed)
  })

  it.each<[string, DescriptionOperation]>([
    ['同じ文字', { type: 'setText', id: SAMPLE_DESCRIPTION.id, text: SAMPLE_DESCRIPTION.text }],
    ['同じ KANA', { type: 'setKana', id: SAMPLE_DESCRIPTION.id, kana: SAMPLE_DESCRIPTION.kana }],
  ])('%sで確定しても、帳簿を書かず、取り消しに積まない', async (_label, operation) => {
    const { storage, store } = await setupSampleLedger()
    const saveText = vi.spyOn(storage, 'saveText')

    expect(store.changeDescriptions(operation)).toEqual({ ok: true })
    await store.flushSaves()

    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })
})

describe('断る', () => {
  it.each<[string, string, DescriptionOperation]>([
    ['摘要が空', 'emptyText', { type: 'add', text: '', kana: '' }],
    ['先頭が式の記号', 'leadingFormulaSymbol', { type: 'add', text: '-架空の返金', kana: 'HENKIN' }],
    ['同じ摘要が登録にある', 'duplicateText', { type: 'add', text: '1月分', kana: 'ICHIGATSU' }],
    ['KANA が半角の英字と数字でない', 'invalidKana', { type: 'setKana', id: SAMPLE_DESCRIPTION.id, kana: 'いちがつ' }],
  ])('%sときは、理由（%s）を返し、帳簿を書かず、取り消しに積まない', async (_label, reason, operation) => {
    const { storage, store } = await setupSampleLedger()
    const saveText = vi.spyOn(storage, 'saveText')

    expect(store.changeDescriptions(operation)).toEqual({ ok: false, reason })
    await store.flushSaves()

    expect(descriptionsOf(store)).toEqual([SAMPLE_DESCRIPTION])
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })
})

describe('確定した年度', () => {
  it.each<[string, DescriptionOperation]>([
    ['足す', { type: 'add', text: '架空の文房具', kana: 'BUNBOGU' }],
    ['文字を変える', { type: 'setText', id: SAMPLE_DESCRIPTION.id, text: '架空の月分' }],
    ['KANA を変える', { type: 'setKana', id: SAMPLE_DESCRIPTION.id, kana: 'ICHIGATSU' }],
    ['消す', { type: 'delete', id: SAMPLE_DESCRIPTION.id }],
  ])('%sと、closedYear を返し、office.json を変えない', async (_label, operation) => {
    const { storage, store } = await setupSampleLedger({ editYear: closeSampleYear })
    const saveText = vi.spyOn(storage, 'saveText')

    expect(store.changeDescriptions(operation)).toEqual({ ok: false, reason: 'closedYear' })
    await store.flushSaves()

    expect(descriptionsOf(store)).toEqual([SAMPLE_DESCRIPTION])
    expect(saveText).not.toHaveBeenCalled()
    expect(store.canUndo.value).toBe(false)
  })
})
