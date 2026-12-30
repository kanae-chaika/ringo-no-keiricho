// @vitest-environment happy-dom
import { enableAutoUnmount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { createStorage } from '../../src/storage'
import { click, clickableByName, firstMissingInOrder, monthDayLabel, mountApp, recentBookOpenButton, recentBookRow, selectedTabName, tabs, textOf, timeLabel } from './mountApp'

enableAutoUnmount(afterEach)

// order「6. ブラウザ用の実装と見本の帳簿」: ブラウザ用の実装で、はじめの画面の最近開いた帳簿の一覧に見本の帳簿が出て、開くと出納帳に見本の行が出る。
// Tauri の外（このテスト）では createStorage がブラウザ用の保存先（見本の帳簿入り）を返す。store は本物を使う。
// 見本の帳簿（src/storage/sampleBook.ts）: 2026年、青色。現金の開始残高は0。
//   4/1 りんごの売上 収入 12,800 / 4/3 包装紙 支出 1,650 / 4/10 みかんの売上 収入 9,400 / 4/15 値札シール 支出 880
const NOW = () => new Date('2026-04-20T09:30:00+09:00')

describe('ブラウザ用の実装で開く', () => {
  it('窓で選ばなくても、はじめの画面の最近開いた帳簿の一覧に、見本の帳簿が出る', async () => {
    const { wrapper, session } = await mountApp(await createStorage(), NOW)

    expect(session.view.value).toBe('start')
    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
    const row = textOf(recentBookRow(wrapper, '見本の青果店', 2026))
    expect(row).toContain('見本の青果店')
    expect(row).toContain('2026年')
    expect(recentBookOpenButton(wrapper, '見本の青果店', 2026).attributes('disabled')).toBeUndefined()
  })

  it('見本の帳簿を選ぶと、出納帳（現金）に見本の行が日付順に、残高とともに出る', async () => {
    const { wrapper } = await mountApp(await createStorage(), NOW)

    await click(recentBookOpenButton(wrapper, '見本の青果店', 2026))

    const header = wrapper.get('header')
    expect(textOf(header)).toContain('見本の青果店')
    expect(clickableByName(header, '2026年').exists()).toBe(true)
    expect(textOf(header)).toContain('未確定')

    const main = wrapper.get('main')
    expect(textOf(main.get('h1'))).toBe('出納帳')
    expect(selectedTabName(main)).toBe('⌘1現金')
    // 見本の帳簿で使っている cash の口座は現金だけ（ほかの口座は伝票も開始残高も無い）
    expect(tabs(main).map(textOf)).toEqual(['⌘1現金'])

    const text = textOf(main)
    const table = text.slice(text.indexOf('番号'))
    expect(
      firstMissingInOrder(table, [
        ...['番号', '日付', '相手科目', '補助科目', '摘要', '収入', '支出', '残高'],
        ...['期首', '開始残高'],
        ...['4/1', '売上高', 'りんごの売上', '12,800', '12,800'],
        ...['4/3', '消耗品費', '包装紙', '1,650', '11,150'],
        ...['4/10', '売上高', 'みかんの売上', '9,400', '20,550'],
        ...['4/15', '消耗品費', '値札シール', '880', '19,670'],
      ]),
    ).toBeNull()
    // 出納帳の伝票の行には「振伝」の印を付けない
    expect(table).not.toContain('振伝')
  })

  it('見出しに、現在の残高と、今日の月の収入・支出が出る', async () => {
    const { wrapper } = await mountApp(await createStorage(), NOW)

    await click(recentBookOpenButton(wrapper, '見本の青果店', 2026))

    const text = textOf(wrapper.get('main'))
    const heading = text.slice(0, text.indexOf('番号'))
    expect(firstMissingInOrder(heading, ['現在の残高', '19,670', '4月の収入', '22,200', '4月の支出', '2,530'])).toBeNull()
  })

  it('開いたあとで、はじめの画面へ戻ると、一覧の行に、開いた日時が出る', async () => {
    const { wrapper } = await mountApp(await createStorage(), NOW)
    await click(recentBookOpenButton(wrapper, '見本の青果店', 2026))

    await click(clickableByName(wrapper.get('header'), 'はじめの画面'))

    expect(textOf(wrapper.get('h1'))).toBe('帳簿を選ぶ')
    const row = textOf(recentBookRow(wrapper, '見本の青果店', 2026))
    expect(row).toContain(monthDayLabel(NOW()))
    expect(row).toContain(timeLabel(NOW()))
  })
})
