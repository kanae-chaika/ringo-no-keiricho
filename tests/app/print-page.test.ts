// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { compileStyle, parse } from 'vue/compiler-sfc'
import { zoomFactor } from '@core/input'
import printPageSource from '../../src/pages/PrintPage.vue?raw'
import { SAMPLE_OFFICE_NAME, SAMPLE_YEAR } from '../fixtures/sampleBook'
import { CLOSED_AT, asClosedYear } from '../fixtures/closedYear'
import { press } from './cashbookInput'
import { click, clickableByName, compact, mountApp, textOf } from './mountApp'
import {
  PAPER_LANDSCAPE,
  PAPER_PORTRAIT,
  PDF_FAILED,
  PRINT_FAILED,
  checkboxStates,
  chooseOption,
  failureBadge,
  openPrint,
  optionTexts,
  paperText,
  previewPageRows,
  printHeader,
  printHeading,
  printPaper,
  printReceiver,
  printedPageRows,
  printSettings,
  savePdf,
  selectByLabel,
  selectNames,
  selectedText,
  toggleCheckbox,
  withPrintReceiver,
} from './printPage'
import { setupSampleLedger } from './transferLedger'
import { choosePeriod, openPage } from './transferPage'

enableAutoUnmount(afterEach)

// 印刷の画面（Issue 旧#16、order 1回目・2回目、docs/design/Print.dc.html）。
// 本物の store と画面で、見本の帳簿（tests/fixtures/sampleBook.ts。2024年。今日は 2024-12-12）を開く。
// 保存の窓と印刷の窓は差し替える（実際の窓・PDF のページ分けと寸法は、人が実機で確かめる）。
// ページ分けの計算は core（tests/ledger-print-pages.test.ts）で確かめる。happy-dom では高さが測れないので、ここでは1ページに収まる。
const NOW = (): Date => new Date('2024-12-12T09:30:00+09:00')
const PRINT_BUTTON = '印刷・PDF'
const JOURNAL = '仕訳日記帳'
// 画面（メニュー）の名前。印刷できるのは総勘定元帳だけなので、印刷の画面の見出しは「印刷・PDF　総勘定元帳」
const LEDGER = '総勘定元帳・補助元帳'
const PRINT_TITLES: Record<string, string> = { 仕訳日記帳: '仕訳日記帳', '総勘定元帳・補助元帳': '総勘定元帳', '訂正・削除の履歴': '訂正・削除の履歴' }
const HISTORY = '訂正・削除の履歴'
const FULL_YEAR = `${SAMPLE_YEAR}年1月1日 〜 ${SAMPLE_YEAR}年12月31日`

async function mountBook(receiver = printReceiver()) {
  const { storage: inner, folder } = await setupSampleLedger({ editYear: (year) => asClosedYear(year, CLOSED_AT) })
  const storage = withPrintReceiver(inner, receiver)
  const mounted = await mountApp(storage, NOW)
  await mounted.session.openBook(folder)
  await flushPromises()
  return { ...mounted, storage, folder, receiver }
}

async function mountPrint(page: string, receiver = printReceiver()) {
  const mounted = await mountBook(receiver)
  await openPage(mounted.wrapper, page)
  await openPrint(mounted.wrapper, PRINT_BUTTON)
  return mounted
}

function mainTitle(wrapper: VueWrapper): string | null {
  const main = wrapper.find('main')
  if (!main.exists()) return null
  const heading = main.find('h1')
  return heading.exists() ? textOf(heading) : null
}

let scrollIntoView: MockInstance<Element['scrollIntoView']>

beforeEach(() => {
  scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {})
})
afterEach(() => {
  scrollIntoView.mockRestore()
})

describe('帳票の画面から開く・戻る', () => {
  it('スクロールしても、見出しの行は紙の見本より手前でウインドウの上端に残る', async () => {
    const { wrapper } = await mountPrint(JOURNAL)
    const header = printHeader(wrapper).element
    const id = header.getAttributeNames().find((name) => name.startsWith('data-v-'))
    if (id === undefined) throw new Error('印刷の画面のスタイルがない')

    // Vitest は .vue の CSS を読み込まないため、画面のスタイルを文書に入れる。
    const { descriptor } = parse(printPageSource)
    const style = document.createElement('style')
    style.textContent = descriptor.styles.map(({ content, scoped }) =>
      compileStyle({ source: content, filename: 'PrintPage.vue', id, scoped }).code,
    ).join('\n')
    document.head.appendChild(style)
    try {
      const heading = getComputedStyle(header)
      expect(heading.position).toBe('sticky')
      expect(heading.top).toBe('0px')
      expect(Number(heading.zIndex)).toBeGreaterThan(0)
    } finally {
      style.remove()
    }
  })

  it.each([JOURNAL, LEDGER, HISTORY])('%s の「印刷・PDF」で、見出しに帳票の名前を付けた印刷の画面が開き、「‹」（「<画面の名前>へ戻る」）で元の画面に戻る', async (page) => {
    const { wrapper } = await mountBook()
    await openPage(wrapper, page)

    await openPrint(wrapper, PRINT_BUTTON)

    expect(printHeading(wrapper)).toBe(compact(`印刷・PDF　${PRINT_TITLES[page]}`))
    const header = printHeader(wrapper)
    expect(textOf(clickableByName(header, 'PDF保存'))).toBe(compact('PDF保存'))
    expect(textOf(clickableByName(header, '印刷'))).toBe('印刷')

    await click(clickableByName(header, `${page}へ戻る`))
    await flushPromises()

    expect(printHeading(wrapper)).toBeNull()
    expect(mainTitle(wrapper)).toBe(page)
  })

  it.each(['[', 'ArrowLeft'])('command + %s でも元の画面に戻る', async (key) => {
    const { wrapper } = await mountPrint(HISTORY)

    document.body.dispatchEvent(new KeyboardEvent('keydown', { key, metaKey: true, bubbles: true, cancelable: true }))
    await flushPromises()

    expect(printHeading(wrapper)).toBeNull()
    expect(mainTitle(wrapper)).toBe(HISTORY)
  })
})

describe('左の設定', () => {
  it('仕訳日記帳: 期間・勘定科目・並び順・用紙と、入れるもの（事業所の名前・ページ番号はオン、印刷した日はオフ）', async () => {
    const { wrapper } = await mountPrint(JOURNAL)

    expect(selectNames(wrapper)).toEqual(['期間', '勘定科目', '並び順', '用紙'])
    expect(checkboxStates(wrapper)).toEqual([
      ['事業所の名前', true],
      ['ページ番号', true],
      ['印刷した日', false],
    ])
    expect(textOf(printSettings(wrapper))).toContain('入れるもの')
  })

  it('総勘定元帳: 期間・勘定科目・用紙。勘定科目に「すべての勘定科目」は無い', async () => {
    const { wrapper } = await mountPrint(LEDGER)

    expect(selectNames(wrapper)).toEqual(['期間', '勘定科目', '用紙'])
    const accounts = optionTexts(selectByLabel(wrapper, '勘定科目'))
    expect(accounts.length).toBeGreaterThan(0)
    expect(accounts.some((text) => text.includes('すべて'))).toBe(false)
    expect(checkboxStates(wrapper)).toEqual([
      ['事業所の名前', true],
      ['ページ番号', true],
      ['印刷した日', false],
    ])
  })

  it('訂正・削除の履歴: 選ぶ項目は用紙だけ（画面で絞り込んでいる条件のまま出す）', async () => {
    const { wrapper } = await mountPrint(HISTORY)

    expect(selectNames(wrapper)).toEqual(['用紙'])
    expect(checkboxStates(wrapper)).toEqual([
      ['事業所の名前', true],
      ['ページ番号', true],
      ['印刷した日', false],
    ])
  })

  it.each([JOURNAL, LEDGER, HISTORY])('%s: 用紙は A4 縦から始まり、A4 横も選べる', async (page) => {
    const { wrapper } = await mountPrint(page)

    const paper = selectByLabel(wrapper, '用紙')
    expect(optionTexts(paper)).toEqual([compact(PAPER_PORTRAIT), compact(PAPER_LANDSCAPE)])
    expect(selectedText(paper)).toBe(compact(PAPER_PORTRAIT))
  })

  it('試算表だけの項目（出すもの・取引のない勘定科目を隠す）は出さない', async () => {
    const { wrapper } = await mountPrint(JOURNAL)

    const text = textOf(printSettings(wrapper))
    expect(text).not.toContain('出すもの')
    expect(text).not.toContain('取引のない勘定科目を隠す')
  })
})

describe('紙の上の並び（仕訳日記帳・総勘定元帳・訂正・削除の履歴）', () => {
  it('帳票の名前・事業所の名前・期間の行・ページ番号を出し、初めは印刷日を出さない', async () => {
    const { wrapper } = await mountPrint(JOURNAL)

    const text = paperText(wrapper)
    expect(text).toContain(JOURNAL)
    expect(text).toContain(compact(SAMPLE_OFFICE_NAME))
    expect(text).toContain(compact(FULL_YEAR))
    expect(text).toContain('1/1')
    expect(text).not.toContain('印刷日')
  })

  it('「印刷した日」を入れると、期間の行に「印刷日 2024年12月12日」を出す', async () => {
    const { wrapper } = await mountPrint(JOURNAL)

    await toggleCheckbox(wrapper, '印刷した日')

    expect(paperText(wrapper)).toContain(compact(`${FULL_YEAR}印刷日 2024年12月12日`))
  })

  it('「事業所の名前」「ページ番号」を外すと、紙から消える', async () => {
    const { wrapper } = await mountPrint(JOURNAL)

    await toggleCheckbox(wrapper, '事業所の名前')
    await toggleCheckbox(wrapper, 'ページ番号')

    const text = paperText(wrapper)
    expect(text).not.toContain(compact(SAMPLE_OFFICE_NAME))
    expect(text).not.toContain('1/1')
  })
})

describe('仕訳日記帳の紙', () => {
  it('画面で選んでいる期間を最初の値にし、印刷の画面で変えると紙がその場で変わる', async () => {
    const { wrapper } = await mountBook()
    await openPage(wrapper, JOURNAL)
    await choosePeriod(wrapper, '2月')

    await openPrint(wrapper, PRINT_BUTTON)

    // 2024年はうるう年
    expect(paperText(wrapper)).toContain(compact(`${SAMPLE_YEAR}年2月1日 〜 ${SAMPLE_YEAR}年2月29日`))
    expect(selectedText(selectByLabel(wrapper, '期間'))).toBe('2月')

    await chooseOption(wrapper, '期間', '決算整理')

    expect(paperText(wrapper)).toContain(compact(`${SAMPLE_YEAR}年 決算整理`))
  })

  it('紙にも「記帳日」の列と「決算整理」の印を出す', async () => {
    const { wrapper } = await mountPrint(JOURNAL)

    const text = paperText(wrapper)
    expect(text).toContain('記帳日')
    expect(text).toContain('決算整理')
    expect(text).toContain('ノートパソコン')
  })
})

describe('総勘定元帳の紙', () => {
  it('左上は「総勘定元帳（現金）」の形。「補助科目：すべて」と「期末残高」は出さない', async () => {
    const { wrapper } = await mountPrint(LEDGER)

    expect(selectedText(selectByLabel(wrapper, '勘定科目'))).toBe('現金')
    const text = paperText(wrapper)
    expect(text).toContain('総勘定元帳（現金）')
    expect(text).not.toContain('補助科目：すべて')
    expect(text).not.toContain('期末残高')
  })

  it('勘定科目を変えると、紙の帳票の名前が変わる', async () => {
    const { wrapper } = await mountPrint(LEDGER)

    await chooseOption(wrapper, '勘定科目', '普通預金')

    expect(paperText(wrapper)).toContain('総勘定元帳（普通預金）')
  })
})

describe('ページに分けたとき', () => {
  // 紙の本文の高さと行の高さを差し替え、何ページかに分かれるようにする（happy-dom では高さが測れないため）。
  // 本文は 100、行は 30 なので、1ページに3行まで入る。2行の伝票は、3行目を使ったページには入らず次のページへ送られる
  const BODY_HEIGHT = 100
  const ROW_HEIGHT = 30
  // 行の高さ。0 にすると、全部の行が1ページに入る（分ける前の行の並びを読むのに使う）
  let rowHeight = ROW_HEIGHT
  let rects: MockInstance<Element['getBoundingClientRect']>

  beforeEach(() => {
    rowHeight = ROW_HEIGHT
    rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const height = this.hasAttribute('data-print-body') ? BODY_HEIGHT : this.hasAttribute('data-print-row') ? rowHeight : 0
      return new DOMRect(0, 0, 0, height)
    })
  })
  afterEach(() => {
    rects.mockRestore()
  })

  function pagerText(wrapper: VueWrapper): string {
    const previous = clickableByName(wrapper, '前のページ')
    const parent = previous.element.parentElement
    if (parent === null) throw new Error('ページの送りが無い')
    return compact(parent.textContent ?? '')
  }

  it('どのページにも帳票の名前・事業所の名前・期間の行・表の見出しの行とページ番号を出し、「‹」「›」でページを移る', async () => {
    const { wrapper } = await mountPrint(JOURNAL)

    const total = Number(/^1\/(\d+)ページ$/.exec(pagerText(wrapper).replace(/[‹›]/g, ''))?.[1])
    expect(total).toBeGreaterThan(1)
    expect(clickableByName(wrapper, '前のページ').attributes('disabled')).toBeDefined()

    const seen: string[] = []
    for (let page = 1; page <= total; page += 1) {
      const text = paperText(wrapper)
      expect(text).toContain(JOURNAL)
      expect(text).toContain(compact(SAMPLE_OFFICE_NAME))
      expect(text).toContain(compact(FULL_YEAR))
      expect(text).toContain('記帳日')
      expect(text).toContain(`${page}/${total}`)
      seen.push(text)
      if (page < total) await click(clickableByName(wrapper, '次のページ'))
    }
    expect(clickableByName(wrapper, '次のページ').attributes('disabled')).toBeDefined()
    // 合計の行は最後のページだけ
    expect(seen.filter((text) => text.includes('合計'))).toHaveLength(1)
    expect(seen.at(-1)).toContain('合計')

    await click(clickableByName(wrapper, '前のページ'))

    expect(paperText(wrapper)).toContain(`${total - 1}/${total}`)
  })

  it('見本と印刷・PDF 用のページのどちらも、全部の行が元の順で1回ずつ出て、1ページに収まる伝票の行は同じページにまとまる', async () => {
    // 分ける前の行の並び（全部の行を1ページに入れたもの）
    rowHeight = 0
    const whole = await mountPrint(JOURNAL)
    const allRows = printedPageRows(whole.wrapper).flat()
    expect(printedPageRows(whole.wrapper)).toHaveLength(1)
    // 見本の帳簿は、伝票の行が9行（no2 は3行）と合計の行
    expect(allRows).toHaveLength(10)
    whole.wrapper.unmount()

    rowHeight = ROW_HEIGHT
    const { wrapper } = await mountPrint(JOURNAL)

    const printed = printedPageRows(wrapper)
    // no1 / no2 の3行（1ページ目の空きには入れない） / no4〜no6 / no7・no8・合計
    expect(printed.map((rows) => rows.length)).toEqual([1, 3, 3, 3])
    expect(printed.flat()).toEqual(allRows)
    const rentPages = printed.map((rows) => rows.filter((row) => ['家賃', '文房具', '3,300'].some((word) => row.includes(`|${word}|`))).length)
    expect(rentPages).toEqual([0, 3, 0, 0])
    expect(printed[1].join('\n')).toContain('地代家賃')
    expect(printed[1].join('\n')).toContain('文房具')
    expect(printed[1].join('\n')).toContain('|現金|')
    // 見本も同じ分け方
    expect(await previewPageRows(wrapper)).toEqual(printed)
  })

  it('ページ番号を外すと、ページの下の中央の「2 / N」だけが消える', async () => {
    const { wrapper } = await mountPrint(JOURNAL)
    await click(clickableByName(wrapper, '次のページ'))
    const total = pagerText(wrapper).replace(/[‹›]/g, '').replace(/^2\//, '').replace('ページ', '')
    const before = paperText(wrapper)
    expect(before.endsWith(`2/${total}`)).toBe(true)

    await toggleCheckbox(wrapper, 'ページ番号')

    expect(paperText(wrapper)).toBe(before.slice(0, -`2/${total}`.length))
  })

  it.each(['総勘定元帳', '補助元帳'])('%s の繰越金額は改ページ時だけ表示し、月の合計行をまたいでも直前の残高を引き継ぐ', async (kind) => {
    const { wrapper, receiver } = await mountBook()
    await openPage(wrapper, LEDGER)
    const account = wrapper.get('aside[aria-label="勘定科目"]').findAll('button').find((button) => /^普通預金\d+$/.test(textOf(button)))
    if (account === undefined) throw new Error('普通預金の勘定科目が無い')
    await click(account)
    if (kind === '補助元帳') await click(clickableByName(wrapper.get('main'), kind))

    const isCarry = (row: string) => row.split('|').includes('繰越金額')
    rowHeight = 0
    await openPrint(wrapper, PRINT_BUTTON)
    const whole = printedPageRows(wrapper)
    expect(whole).toHaveLength(1)
    expect(whole[0].some(isCarry)).toBe(false)
    expect(whole[0].length).toBeGreaterThan(3)

    await click(clickableByName(printHeader(wrapper), `${LEDGER}へ戻る`))
    rowHeight = 45
    await openPrint(wrapper, PRINT_BUTTON)

    const pages = printedPageRows(wrapper)
    expect(pages.length).toBeGreaterThan(2)
    expect(pages.flat().filter((row) => !isCarry(row))).toEqual(whole[0])
    expect(pages[0].some(isCarry)).toBe(false)

    let lastBalance = ''
    let crossedSummary = false
    for (const [index, rows] of pages.entries()) {
      expect(rows.length * rowHeight).toBeLessThanOrEqual(BODY_HEIGHT)
      const originalRows = rows.filter((row) => !isCarry(row))
      expect(originalRows.length).toBeGreaterThan(0)
      if (index > 0) {
        expect(rows.filter(isCarry)).toEqual([rows[0]])
        expect(lastBalance).not.toBe('')
        expect(rows[0].split('|').at(-1)).toBe(lastBalance)
      }
      for (const row of originalRows) {
        const balance = row.split('|').at(-1)
        if (balance !== undefined && balance !== '') lastBalance = balance
      }
      if (index < pages.length - 1 && /\d+月.*合計/.test(originalRows.at(-1)?.split('|')[4] ?? '')) crossedSummary = true
    }
    expect(crossedSummary).toBe(true)
    expect(await previewPageRows(wrapper)).toEqual(pages)
    await savePdf(wrapper)
    expect(receiver.pdfCalls).toHaveLength(1)
    if (kind === '総勘定元帳') {
      await chooseOption(wrapper, '勘定科目', '現金')
      const cash = printedPageRows(wrapper)
      expect(cash[0][0]).toContain('前期繰越')
      expect(cash[0].some(isCarry)).toBe(false)
    }
  })

  it('総勘定元帳で、繰越金額を足すと本文からはみ出す高い行のページには、繰越金額を出さない', async () => {
    rowHeight = BODY_HEIGHT * 0.6
    const { wrapper } = await mountPrint(LEDGER)

    const pages = printedPageRows(wrapper)
    expect(pages.length).toBeGreaterThan(1)
    expect(pages.every((rows) => rows.length === 1)).toBe(true)
    expect(pages.flat().some((row) => row.includes('繰越金額'))).toBe(false)
  })
})

describe('PDF保存', () => {
  it('PDF の完了に失敗したときは、札の理由に元の失敗文と最終出力先を出す', async () => {
    const path = '/架空/表.pdf'
    const receiver = printReceiver({ savePdf: async () => { throw `PDF を書けません: ${path}` } })
    const { wrapper } = await mountPrint(JOURNAL, receiver)

    await savePdf(wrapper)

    expect(failureBadge(wrapper)).toEqual({ text: PDF_FAILED, title: `エラーの内容: PDF を書けません: ${path}` })
  })

  it.each([
    [JOURNAL, `${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_仕訳日記帳.pdf`],
    [LEDGER, `${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_総勘定元帳_現金.pdf`],
    [HISTORY, `${SAMPLE_YEAR}年_${SAMPLE_OFFICE_NAME}_訂正・削除の履歴.pdf`],
  ])('%s: 名前の初めの値 %s と用紙の向きだけを渡す', async (page, name) => {
    const { wrapper, receiver } = await mountPrint(page)

    await savePdf(wrapper)

    expect(receiver.pdfCalls).toEqual([{ name, orientation: 'portrait' }])
    expect(receiver.printCalls).toEqual([])
    expect(failureBadge(wrapper)).toBeNull()
  })

  it('期間を絞っていれば、名前に期間を付ける。A4 横を選べば、横で保存する', async () => {
    const { wrapper, receiver } = await mountPrint(JOURNAL)

    await chooseOption(wrapper, '期間', '1月')
    await chooseOption(wrapper, '用紙', PAPER_LANDSCAPE)
    await savePdf(wrapper)

    expect(receiver.pdfCalls).toEqual([{ name: `${SAMPLE_YEAR}年1月_${SAMPLE_OFFICE_NAME}_仕訳日記帳.pdf`, orientation: 'landscape' }])
  })

  it('保存できなかったときは、見出しの行に「保存できませんでした」の札を出し、理由を title に出す。次に保存できたら消す', async () => {
    let isFailing = true
    const receiver = printReceiver({
      savePdf: async () => {
        if (isFailing) throw new Error('No space left on device (os error 28)')
        return 'saved'
      },
    })
    const { wrapper } = await mountPrint(JOURNAL, receiver)

    await savePdf(wrapper)

    const badge = failureBadge(wrapper)
    expect(badge?.text).toBe(PDF_FAILED)
    expect(badge?.title).toBe('保存先のディスクの空き容量が足りません。いらないファイルを消して空きを増やすと、保存できます。')

    isFailing = false
    await savePdf(wrapper)

    expect(failureBadge(wrapper)).toBeNull()
  })

  it('保存の窓で取りやめたときは、失敗にせず札も出さない', async () => {
    const { wrapper, receiver } = await mountPrint(JOURNAL, printReceiver({ savePdf: async () => 'canceled' }))

    await savePdf(wrapper)

    expect(receiver.pdfCalls).toHaveLength(1)
    expect(failureBadge(wrapper)).toBeNull()
  })
})

describe('印刷', () => {
  it('用紙の向きを渡して印刷の窓を出す', async () => {
    const { wrapper, receiver } = await mountPrint(LEDGER)

    await printPaper(wrapper)
    await chooseOption(wrapper, '用紙', PAPER_LANDSCAPE)
    await printPaper(wrapper)

    expect(receiver.printCalls).toEqual([{ orientation: 'portrait' }, { orientation: 'landscape' }])
    expect(receiver.pdfCalls).toEqual([])
  })

  it('印刷できなかったときは「印刷できませんでした」の札を出し、理由を title に出す', async () => {
    const receiver = printReceiver({
      print: async () => {
        throw '印刷を終えられません'
      },
    })
    const { wrapper } = await mountPrint(HISTORY, receiver)

    await printPaper(wrapper)

    const badge = failureBadge(wrapper)
    expect(badge?.text).toBe(PRINT_FAILED)
    expect(badge?.title).toBe('エラーの内容: 印刷を終えられません')
  })

  it('印刷の窓で取りやめたときは、失敗にせず札も出さない', async () => {
    const { wrapper, receiver } = await mountPrint(JOURNAL, printReceiver({ print: async () => 'canceled' }))

    await printPaper(wrapper)

    expect(receiver.printCalls).toHaveLength(1)
    expect(failureBadge(wrapper)).toBeNull()
  })
})

describe('行の高さを測る入れ物', () => {
  // 倍率がかかったまま測ると、1行の高さが画面の画素に丸められ、印刷でページの最後の行が切れる
  it('表示の大きさの倍率を打ち消して並べる。表示の大きさを変えると、それに合わせて変わる', async () => {
    const { wrapper, store } = await mountPrint(JOURNAL)
    const zoom = (): number => Number(wrapper.get<HTMLElement>('.measure').element.style.getPropertyValue('zoom'))

    expect(zoom() * zoomFactor(100)).toBeCloseTo(1)

    await store.changeZoom('out')
    await flushPromises()

    expect(zoom() * zoomFactor(90)).toBeCloseTo(1)
  })
})

describe('紙の見本', () => {
  // happy-dom は大きさを計算しないので、style の倍率で確かめる。1倍で並べないと、WebKit で本文が測った高さより高くなり、ページの最後の行が切れる
  it('紙は、枠と表示の大きさの倍率を打ち消して1倍で並べ、transform で枠の大きさに縮める', async () => {
    const { wrapper, store } = await mountPrint(JOURNAL)
    await store.changeZoom('out')
    await flushPromises()

    const frame = wrapper.get<HTMLElement>('.preview').element
    const paper = wrapper.get<HTMLElement>('.preview-paper').element
    const zoom = Number(paper.style.getPropertyValue('zoom'))
    expect(Number(frame.style.getPropertyValue('zoom')) * zoom * zoomFactor(90)).toBeCloseTo(1)
    expect(paper.style.transform).toBe(`scale(${1 / zoom})`)
  })
})

describe('帳簿を開き直したとき', () => {
  it('印刷の画面を閉じ、前の設定と札を残さない', async () => {
    const receiver = printReceiver({
      savePdf: async () => {
        throw new Error('架空の書き込みの失敗')
      },
    })
    const { wrapper, session, folder } = await mountPrint(JOURNAL, receiver)
    await chooseOption(wrapper, '期間', '1月')
    await savePdf(wrapper)
    expect(failureBadge(wrapper)?.text).toBe(PDF_FAILED)

    await session.openBook(folder)
    await flushPromises()

    expect(printHeading(wrapper)).toBeNull()

    await openPage(wrapper, JOURNAL)
    await openPrint(wrapper, PRINT_BUTTON)

    expect(selectedText(selectByLabel(wrapper, '期間'))).toBe('全期間')
    expect(failureBadge(wrapper)).toBeNull()
  })

  it('印刷の画面が閉じたあとは、command + F で検索の画面へ移る', async () => {
    const { wrapper, session, folder } = await mountPrint(JOURNAL)

    await session.openBook(folder)
    await flushPromises()
    expect(printHeading(wrapper)).toBeNull()

    // ヘッダーのある画面に戻り、command + F をまた受ける
    await press('f', { metaKey: true })
    await flushPromises()

    expect(mainTitle(wrapper)).toBe('仕訳を検索')
  })
})

describe('帳簿を変えない', () => {
  it('印刷の画面を開いて設定を変え、PDF に保存・印刷しても、帳簿のファイルは変わらない', async () => {
    const { wrapper, storage, folder } = await mountBook()
    const yearBefore = await storage.readText(folder, `${SAMPLE_YEAR}.json`)
    const officeBefore = await storage.readText(folder, 'office.json')

    for (const page of [JOURNAL, LEDGER, HISTORY]) {
      await openPage(wrapper, page)
      await openPrint(wrapper, PRINT_BUTTON)
      await chooseOption(wrapper, '用紙', PAPER_LANDSCAPE)
      await savePdf(wrapper)
      await printPaper(wrapper)
      await click(clickableByName(printHeader(wrapper), `${page}へ戻る`))
      await flushPromises()
    }

    expect(await storage.readText(folder, `${SAMPLE_YEAR}.json`)).toBe(yearBefore)
    expect(await storage.readText(folder, 'office.json')).toBe(officeBefore)
  })
})
