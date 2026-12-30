import { describe, expect, it } from 'vitest'
import type { Procedure } from '@core/model'
import { closeSampleYear, readOffice, setupSampleLedger } from './transferLedger'

// 事務手続の書類の保存（store）。保存形式.md 3.6、要件定義.md 5.11。

const FIRST: Procedure = { from: '2027-01-01', operator: '架空 太郎', deadline: '取引の翌月末まで', location: '事務所のパソコン', other: '' }

describe('事務手続の書類を保存する', () => {
  it('初めての保存は、office.json の procedures に1つ入る', async () => {
    const { storage, store, folder } = await setupSampleLedger()

    const result = store.saveProcedure({ procedure: FIRST, mode: 'fix' })
    await store.flushSaves()

    expect(result).toEqual({ ok: true })
    expect((await readOffice(storage, folder)).procedures).toEqual([FIRST])
  })

  it('「次の書類を作る」は足し、「修正」は最後の書類を書き換える', async () => {
    const { storage, store, folder } = await setupSampleLedger()
    store.saveProcedure({ procedure: FIRST, mode: 'fix' })

    store.saveProcedure({ procedure: { ...FIRST, from: '2027-05-10', operator: '架空 花子' }, mode: 'next' })
    store.saveProcedure({ procedure: { ...FIRST, from: '2027-06-01', operator: '架空 花子', location: '架空の外付けディスク' }, mode: 'fix' })
    await store.flushSaves()

    expect((await readOffice(storage, folder)).procedures).toEqual([
      FIRST,
      { ...FIRST, from: '2027-06-01', operator: '架空 花子', location: '架空の外付けディスク' },
    ])
  })

  it('1回の取り消しで保存の前に戻り、やり直すと戻る', async () => {
    const { storage, store, folder } = await setupSampleLedger()
    store.saveProcedure({ procedure: FIRST, mode: 'fix' })

    store.undo()
    await store.flushSaves()
    expect((await readOffice(storage, folder)).procedures).toEqual([])
    expect(store.office.value?.procedures).toEqual([])

    store.redo()
    await store.flushSaves()
    expect((await readOffice(storage, folder)).procedures).toEqual([FIRST])
  })

  it('確定済みの年度では断り、帳簿を変えない', async () => {
    const { storage, store, folder } = await setupSampleLedger({ editYear: closeSampleYear })

    const result = store.saveProcedure({ procedure: FIRST, mode: 'fix' })
    await store.flushSaves()

    expect(result).toEqual({ ok: false, reason: 'closedYear' })
    expect((await readOffice(storage, folder)).procedures).toEqual([])
    expect(store.canUndo.value).toBe(false)
  })

  it.each<[string, Partial<Procedure>]>([
    ['適用する日が空', { from: '' }],
    ['担当者が空', { operator: '' }],
    ['入力の期限が空', { deadline: '' }],
    ['保存場所が空', { location: '  ' }],
  ])('%sなら断り、帳簿を変えない', async (_label, edit) => {
    const { store } = await setupSampleLedger()

    const result = store.saveProcedure({ procedure: { ...FIRST, ...edit }, mode: 'fix' })

    expect(result.ok).toBe(false)
    expect(store.office.value?.procedures).toEqual([])
    expect(store.canUndo.value).toBe(false)
  })

  it('保存してある書類と同じ内容なら断り、取り消しの1回分を積まない', async () => {
    const { store } = await setupSampleLedger()
    store.saveProcedure({ procedure: FIRST, mode: 'fix' })
    store.undo()
    store.redo()

    const result = store.saveProcedure({ procedure: { ...FIRST }, mode: 'fix' })

    expect(result).toEqual({ ok: false, reason: 'unchanged' })
    expect(store.office.value?.procedures).toEqual([FIRST])
    store.undo()
    expect(store.office.value?.procedures).toEqual([])
  })

  it('次の書類の適用する日が、前の書類より後でなければ断り、帳簿を変えない', async () => {
    const { store } = await setupSampleLedger()
    store.saveProcedure({ procedure: FIRST, mode: 'fix' })

    const result = store.saveProcedure({ procedure: { ...FIRST, operator: '架空 花子' }, mode: 'next' })

    expect(result.ok).toBe(false)
    expect(store.office.value?.procedures).toEqual([FIRST])
  })
})
