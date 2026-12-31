// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import { compileStyle, parse } from 'vue/compiler-sfc'
import type { Filing } from '@core/model'
import { click, clickableByName, compact, mountApp, storageWithLedgers, textOf } from './mountApp'
import { usageSectionsOf } from '../../src/components/usageGuide'
import { PAGE_GROUPS } from '../../src/stores/pages'
import {
  checkboxStates,
  printHeader,
  printHeading,
  printPaper,
  printReceiver,
  savePdf,
  selectNames,
  toggleCheckbox,
  withPrintReceiver,
} from './printPage'
import { TEST_YEAR, yearFolderOf } from './support'

enableAutoUnmount(afterEach)

// 使い方の画面（Issue 旧#18、要件定義.md 3章・5.12、docs/design/Tsukaikata.dc.html）。
// 文章・項目の並び・キーの札は、docs/design の見本と比べる（見本の文章を、このファイルに書き写さない）。
// 今日は 2026年12月12日。帳簿は 2026年（事務手続の書類が無いことを知らせる窓が出ない年度）。
const NOW = () => new Date('2026-12-12T09:30:00+09:00')
const OFFICE = '架空の事業所'
const PAGE_NAME = '使い方'
const PAPER_TITLE = ['林檎の経理帳', PAGE_NAME]
const FIRST_SECTION = '帳簿を作る・開く'
const SEARCH_SECTION = '仕訳を検索する'
const LEDGER_SECTION = '仕訳日記帳・元帳を見る'
const BALANCE_SECTION = '試算表・残高一覧を見る'
const PRINT_BUTTON = '印刷・PDF'
const PROCEDURES_SECTION = '事務手続の書類を作る'
const DEDUCTION_SECTION = '青色申告特別控除を受けるためには'
// 白色申告の年度では出さない節
const BLUE_ONLY_SECTIONS = [PROCEDURES_SECTION, DEDUCTION_SECTION]

// ---- 見本（docs/design/Tsukaikata.dc.html）の左の項目と本文 ----

// 見本と、使い方の画面のファイルの中身。まだ無いファイルは入らない（読むときに失敗させる）
const SOURCES = import.meta.glob<string>(['../../docs/design/Tsukaikata.dc.html', '../../src/pages/UsagePage.vue', '../../src/components/usageGuide.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
})
const MOCK_PATH = '../../docs/design/Tsukaikata.dc.html'
const PAGE_PATH = '../../src/pages/UsagePage.vue'

function sourceOf(path: string): string {
  const source = SOURCES[path]
  if (source === undefined) throw new Error(`${path} が無い`)
  return source
}

// 見本から、左の項目（nav.toc）と本文（article）だけを取り出して読む。見本のほかの所（フォントの link など）は読み込まない
function readMock(): { toc: Element; article: Element } {
  const source = sourceOf(MOCK_PATH)
  const toc = /<nav class="card toc"[\s\S]*?<\/nav>/.exec(source)?.[0]
  const article = /<article[\s\S]*?<\/article>/.exec(source)?.[0]
  if (toc === undefined || article === undefined) throw new Error('見本に左の項目か本文が無い')
  const template = document.createElement('template')
  template.innerHTML = toc + article
  const found = { toc: template.content.querySelector('nav'), article: template.content.querySelector('article') }
  if (found.toc === null || found.article === null) throw new Error('見本の左の項目か本文を読めない')
  return { toc: found.toc, article: found.article }
}

// 申告の種類ごとの、見本の節。白色申告の年度では、見出しが「事務手続の書類を作る」の節を除く（見本の設計メモ）。
// 節の ID は、節を間に入れると変わるので、見出しで見分ける（左の項目の絞り込みと同じ）
function mockSections(filing: Filing): Element[] {
  const sections = Array.from(readMock().article.querySelectorAll(':scope > section'))
  // Issue #15 の案内を、アーティファクトから見本を写し直すまで期待値に反映する。
  const oldCsvExclusion = '補助残高一覧表は印刷と PDF だけ、'
  for (const section of sections) {
    for (const paragraph of section.querySelectorAll(':scope > p')) {
      const text = paragraph.textContent
      if (text?.includes(oldCsvExclusion)) paragraph.textContent = text.replace(oldCsvExclusion, '')
    }
  }
  return filing === 'blue' ? sections : sections.filter((section) => !BLUE_ONLY_SECTIONS.includes(compact(section.querySelector('h2')?.textContent ?? '')))
}

function mockTocNames(filing: Filing): string[] {
  const names = Array.from(readMock().toc.querySelectorAll('button'), (item) => compact(item.textContent ?? ''))
  return filing === 'blue' ? names : names.filter((name) => !BLUE_ONLY_SECTIONS.includes(name))
}

function mockKeys(filing: Filing): string[] {
  return mockSections(filing).flatMap((section) => Array.from(section.querySelectorAll('.k'), (key) => compact(key.textContent ?? '')))
}

// 紙の本文の行（Q4・Q5）にした見本。1ページ目の2行の題のあとに、見出し・小見出し・段落・リストの1項目（前に「1.」か「・」）・表の1行が並ぶ
function mockPaperRows(filing: Filing): string[] {
  const rows = mockSections(filing).flatMap((section) =>
    Array.from(section.children).flatMap((block): string[] => {
      const text = (item: Element): string => compact(item.textContent ?? '')
      switch (block.tagName) {
        case 'OL':
          return Array.from(block.children, (item, index) => `${index + 1}.${text(item)}`)
        case 'UL':
          return Array.from(block.children, (item) => `・${text(item)}`)
        case 'TABLE':
          return Array.from(block.querySelectorAll('tr'), text)
        case 'H2':
        case 'H3':
        case 'P':
          return [text(block)]
        default:
          throw new Error(`見本の本文に、知らない要素がある: ${block.tagName}`)
      }
    }),
  )
  return [PAPER_TITLE.join(''), ...rows]
}

// 見本の見出しと小見出し（紙では、すぐ後ろの1つと同じページに出す）
function mockHeadings(filing: Filing): string[] {
  return mockSections(filing).flatMap((section) => Array.from(section.querySelectorAll('h2, h3'), (item) => compact(item.textContent ?? '')))
}

// ---- 画面の用意と要素 ----

async function mountOpened(filing: Filing, receiver = printReceiver()) {
  const inner = await storageWithLedgers([{ name: OFFICE, filing, year: TEST_YEAR }])
  const mounted = await mountApp(withPrintReceiver(inner, receiver), NOW)
  await mounted.session.openBook(yearFolderOf(OFFICE, TEST_YEAR))
  await flushPromises()
  return { ...mounted, receiver }
}

async function openUsage(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(wrapper.get('nav'), PAGE_NAME))
}

async function mountUsage(filing: Filing = 'blue', receiver = printReceiver()) {
  const mounted = await mountOpened(filing, receiver)
  await openUsage(mounted.wrapper)
  return mounted
}

function currentMenuPage(wrapper: VueWrapper): string[] {
  return wrapper
    .get('nav')
    .findAll('[aria-current="page"]')
    .map((item) => textOf(item))
}

function mainHeading(wrapper: VueWrapper): string {
  return textOf(wrapper.get('main').get('h1'))
}

// get で得た要素（exists を持たない DOMWrapper）
type Found<T extends Element> = Omit<DOMWrapper<T>, 'exists'>

// 使い方の左の項目（見本の nav.toc。aria-label「使い方の項目」）
function toc(wrapper: VueWrapper): Found<Element> {
  return wrapper.get('main').get('[aria-label="使い方の項目"]')
}

function tocItems(wrapper: VueWrapper): DOMWrapper<Element>[] {
  return toc(wrapper).findAll('button, a')
}

function tocNames(wrapper: VueWrapper): string[] {
  return tocItems(wrapper).map((item) => textOf(item))
}

// 選んだ項目（aria-current="true"）の名前
function selectedItems(wrapper: VueWrapper): string[] {
  return toc(wrapper)
    .findAll('[aria-current="true"]')
    .map((item) => textOf(item))
}

function article(wrapper: VueWrapper): DOMWrapper<Element> {
  const found = wrapper.get('main').findAll('article')
  if (found.length !== 1) throw new Error(`使い方の本文（article）が${found.length}個ある（1個のはず）`)
  return found[0]
}

async function selectSection(wrapper: VueWrapper, heading: string): Promise<Element> {
  await click(clickableByName(toc(wrapper), heading))
  const sections = article(wrapper).findAll('section')
  expect(sections).toHaveLength(1)
  expect(textOf(sections[0].get('h2'))).toBe(compact(heading))
  return sections[0].element
}

// ---- 画面 ----

describe('メニューの「使い方」から開く', () => {
  // メニューにある画面（使い方のほか）と、検索の画面
  const MENU_PAGES = PAGE_GROUPS.flatMap((group) => group.pages.map((page) => page.name)).filter((name) => name !== PAGE_NAME)

  it.each(MENU_PAGES)('「%s」の画面から、メニューのいちばん下の「使い方」で開き、メニューで選択中になる', async (name) => {
    const { wrapper } = await mountOpened('blue')
    await click(clickableByName(wrapper.get('nav'), name))

    await openUsage(wrapper)

    expect(mainHeading(wrapper)).toBe(PAGE_NAME)
    expect(currentMenuPage(wrapper)).toEqual([PAGE_NAME])
  })

  it('検索の画面から、メニューの「使い方」で開く', async () => {
    const { wrapper } = await mountOpened('blue')
    const searchButton = wrapper
      .get('header')
      .findAll('button')
      .filter((item) => textOf(item).endsWith('仕訳を検索'))
    expect(searchButton).toHaveLength(1)
    await click(searchButton[0])
    expect(mainHeading(wrapper)).not.toBe(PAGE_NAME)

    await openUsage(wrapper)

    expect(mainHeading(wrapper)).toBe(PAGE_NAME)
    expect(currentMenuPage(wrapper)).toEqual([PAGE_NAME])
  })

  it('白色申告の年度でも、メニューに出て開ける', async () => {
    const { wrapper } = await mountOpened('white')

    await openUsage(wrapper)

    expect(mainHeading(wrapper)).toBe(PAGE_NAME)
    expect(currentMenuPage(wrapper)).toEqual([PAGE_NAME])
  })
})

describe('見出しの行・左の項目・本文', () => {
  it('見出し「使い方」の行に「印刷・PDF」がある', async () => {
    const { wrapper } = await mountUsage()

    const heading = wrapper.get('main').get('h1').element
    const row = heading.parentElement
    if (row === null) throw new Error('見出しに親が無い')
    expect(Array.from(row.querySelectorAll('button, a'), (item) => compact(item.textContent ?? ''))).toEqual([compact(PRINT_BUTTON)])
  })

  it.each(['blue', 'white'] as const)('左の項目と本文の文字が、見本と同じ並びで出る（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)

    expect(tocNames(wrapper)).toEqual(mockTocNames(filing))
    for (const expected of mockSections(filing)) {
      const section = await selectSection(wrapper, compact(expected.querySelector('h2')?.textContent ?? ''))
      expect(compact(section.textContent ?? '')).toBe(compact(expected.textContent ?? ''))
    }
  })

  it('白色申告の年度では、「事務手続の書類を作る」を左の項目にも本文の見出しにも出さず、青色申告の年度では出す', async () => {
    const blue = await mountUsage('blue')
    expect(tocNames(blue.wrapper)).toContain(PROCEDURES_SECTION)
    await selectSection(blue.wrapper, PROCEDURES_SECTION)
    blue.wrapper.unmount()

    const white = await mountUsage('white')
    expect(tocNames(white.wrapper)).not.toContain(PROCEDURES_SECTION)
    expect(tocNames(white.wrapper)).not.toContain(DEDUCTION_SECTION)
    for (const heading of tocNames(white.wrapper)) {
      await selectSection(white.wrapper, heading)
      expect(textOf(article(white.wrapper))).not.toContain(PROCEDURES_SECTION)
    }
  })

  it('白色申告の年度で出ない節は「事務手続の書類を作る」と「青色申告特別控除を受けるためには」だけで、ほかの節は青色申告の年度と同じ並びで出る（画面と紙）', async () => {
    const blue = await mountUsage('blue')
    const blueHeadings = tocNames(blue.wrapper)
    await openUsagePrint(blue.wrapper)
    const blueRows = printedSheets(blue.wrapper).flatMap((sheet) => sheet.rows)
    blue.wrapper.unmount()

    const white = await mountUsage('white')
    const whiteHeadings = tocNames(white.wrapper)
    await openUsagePrint(white.wrapper)
    const whiteRows = printedSheets(white.wrapper).flatMap((sheet) => sheet.rows)

    expect(whiteHeadings).toEqual(blueHeadings.filter((heading) => !BLUE_ONLY_SECTIONS.includes(heading)))
    expect(whiteHeadings).toEqual(expect.arrayContaining([compact(YEAR_SECTION), compact(BACKUP_SECTION), compact(IMPORT_SECTION)]))
    expect(whiteRows.filter((row) => blueHeadings.includes(row))).toEqual(whiteHeadings)
    expect(blueRows.filter((row) => blueHeadings.includes(row))).toEqual(blueHeadings)
  })

  it('キーは、見本と同じ所に、キーの札（.k）で出す', async () => {
    const { wrapper } = await mountUsage()

    for (const expected of mockSections('blue')) {
      const section = await selectSection(wrapper, compact(expected.querySelector('h2')?.textContent ?? ''))
      expect(keysIn(section)).toEqual(keysIn(expected))
    }
  })
})

// 画面の <style scoped> を、要素に付いている scope の属性（data-v-…）で組み立て、文書に入れる。
// Vitest は .vue の CSS を読み込まないので、happy-dom の getComputedStyle で規則を見るために、ここで入れる（candidate-input.test.ts と同じ）
async function applyPageStyles(element: Element): Promise<HTMLStyleElement> {
  const scopeAttribute = Array.from(element.attributes).find((attribute) => attribute.name.startsWith('data-v-'))
  if (scopeAttribute === undefined) throw new Error('要素に scope の属性がない')
  const { descriptor } = parse(sourceOf(PAGE_PATH))
  const style = document.createElement('style')
  style.textContent = descriptor.styles
    .map((item) => compileStyle({ source: item.content, filename: 'UsagePage.vue', id: scopeAttribute.name, scoped: item.scoped }).code)
    .join('\n')
  document.head.appendChild(style)
  await flushPromises()
  return style
}

describe('左の項目と本文の切り替え', () => {
  it('開いたときは最初の項目の本文だけを出し、その項目に色を付ける', async () => {
    const { wrapper } = await mountUsage()
    const sections = article(wrapper).findAll('section')

    expect(sections).toHaveLength(1)
    expect(textOf(sections[0].get('h2'))).toBe(FIRST_SECTION)
    expect(textOf(article(wrapper))).toBe(compact(mockSections('blue')[0].textContent ?? ''))
    expect(selectedItems(wrapper)).toEqual([FIRST_SECTION])
    expect(tocItems(wrapper).filter((item) => item.classes('on')).map((item) => textOf(item))).toEqual([FIRST_SECTION])
  })

  it('本文をスクロールしても左の項目と色は残り、別の項目を押すと本文は先頭に戻る', async () => {
    const { wrapper } = await mountUsage()
    await selectSection(wrapper, SEARCH_SECTION)
    const body = article(wrapper).element
    const menu = toc(wrapper).element
    const style = await applyPageStyles(body)

    try {
      expect(getComputedStyle(body).overflow).toBe('auto')
      expect(getComputedStyle(menu).overflow).toBe('auto')
      expect(body.contains(menu)).toBe(false)

      body.scrollTop = 250
      body.dispatchEvent(new Event('scroll'))
      await flushPromises()
      expect(body.scrollTop).toBe(250)
      expect(menu.scrollTop).toBe(0)
      expect(selectedItems(wrapper)).toEqual([SEARCH_SECTION])
      expect(tocItems(wrapper).filter((item) => item.classes('on')).map((item) => textOf(item))).toEqual([SEARCH_SECTION])

      // 選んでいる項目をもう一度押しても、先頭に戻る
      await selectSection(wrapper, SEARCH_SECTION)
      expect(article(wrapper).element.scrollTop).toBe(0)

      // 左の項目にフォーカスがあるときのキーは、本文を動かす
      await toc(wrapper).get('.on').trigger('keydown', { key: 'ArrowDown' })
      expect(article(wrapper).element.scrollTop).toBe(40)
      expect(menu.scrollTop).toBe(0)

      await selectSection(wrapper, FIRST_SECTION)
      expect(article(wrapper).element.scrollTop).toBe(0)
      expect(selectedItems(wrapper)).toEqual([FIRST_SECTION])
    } finally {
      style.remove()
    }
  })

  it('前の画面をスクロールした位置を引き継がず、いちばん上から出す。次の画面にも、使い方の位置を残さない', async () => {
    const { wrapper } = await mountUsage()
    const main = wrapper.get('main').element as HTMLElement
    main.scrollTop = 1500
    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    expect(main.scrollTop).toBe(0)

    main.scrollTop = 700
    await openUsage(wrapper)
    expect(main.scrollTop).toBe(0)
  })

  it('ほかの画面へ移ってから使い方を開き直すと、最初の項目に戻る', async () => {
    const { wrapper } = await mountUsage()
    await selectSection(wrapper, SEARCH_SECTION)
    expect(selectedItems(wrapper)).toEqual([SEARCH_SECTION])

    await click(clickableByName(wrapper.get('nav'), '勘定科目・補助科目'))
    expect(mainHeading(wrapper)).not.toBe(PAGE_NAME)

    await openUsage(wrapper)
    expect(article(wrapper).findAll('h2').map((item) => textOf(item))).toEqual([FIRST_SECTION])
    expect(article(wrapper).element.scrollTop).toBe(0)
    expect(selectedItems(wrapper)).toEqual([FIRST_SECTION])
  })
})

// ---- 印刷・PDF ----

// 印刷・PDF に出すページ（data-print-pages の中の紙）ごとの、紙の文字と、本文の行（data-print-row）の文字
function printedSheets(wrapper: VueWrapper): { text: string; rows: string[] }[] {
  return Array.from(wrapper.get('[data-print-pages]').element.children, (sheet) => ({
    text: compact(sheet.textContent ?? ''),
    rows: Array.from(sheet.querySelectorAll('[data-print-row]'), (row) => compact(row.textContent ?? '')),
  }))
}

async function openUsagePrint(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(wrapper.get('main'), PRINT_BUTTON))
  await flushPromises()
}

describe('印刷・PDF', () => {
  it('「印刷・PDF」で印刷の画面（「印刷・PDF　使い方」）を開き、「‹」（「使い方へ戻る」）で使い方の画面に戻る', async () => {
    const { wrapper, receiver } = await mountUsage()

    await openUsagePrint(wrapper)

    expect(printHeading(wrapper)).toBe(compact('印刷・PDF　使い方'))
    expect(receiver.pdfCalls).toEqual([])
    expect(receiver.printCalls).toEqual([])

    await click(clickableByName(printHeader(wrapper), `${PAGE_NAME}へ戻る`))
    await flushPromises()
    expect(printHeading(wrapper)).toBeNull()
    expect(mainHeading(wrapper)).toBe(PAGE_NAME)
  })

  it('左の設定に「用紙」は無く、入れるものは「ページ番号」「印刷した日」だけで、初めはページ番号がオン、印刷した日がオフ', async () => {
    const { wrapper } = await mountUsage()
    await openUsagePrint(wrapper)

    expect(selectNames(wrapper)).toEqual([])
    expect(checkboxStates(wrapper)).toEqual([
      ['ページ番号', true],
      ['印刷した日', false],
    ])
  })

  it.each(['blue', 'white'] as const)('紙に全部の項目を、見本の順に出す。リストの前に「1.」か「・」を付け、表は1行ずつ（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    await selectSection(wrapper, SEARCH_SECTION)
    await openUsagePrint(wrapper)

    const rows = printedSheets(wrapper).flatMap((sheet) => sheet.rows)
    expect(rows).toEqual(mockPaperRows(filing))
    expect(rows.includes(PROCEDURES_SECTION)).toBe(filing === 'blue')
    expect(rows.includes(DEDUCTION_SECTION)).toBe(filing === 'blue')
  })

  it('紙のキーは、紙の印と同じ枠（.mark）で出す', async () => {
    const { wrapper } = await mountUsage()
    await openUsagePrint(wrapper)

    const marks = Array.from(wrapper.get('[data-print-pages]').element.querySelectorAll('.mark'), (item) => compact(item.textContent ?? ''))
    expect(marks).toEqual(mockKeys('blue'))
  })

  it('紙には帳票の名前・事業所の名前・期間の行を出さず、題・本文・ページ番号だけを出す。「印刷した日」を入れると、印刷日を本文の上に出す', async () => {
    const { wrapper } = await mountUsage()
    await openUsagePrint(wrapper)

    const [first] = printedSheets(wrapper)
    expect(first.text).toBe(`${first.rows.join('')}1/1`)
    expect(first.text).not.toContain(compact(OFFICE))

    await toggleCheckbox(wrapper, '印刷した日')

    const [dated] = printedSheets(wrapper)
    expect(dated.text).toBe(`${compact('印刷日 2026年12月12日')}${dated.rows.join('')}1/1`)
  })

  it('PDF の名前の初めの値は「林檎の経理帳_使い方.pdf」で、A4 縦で保存・印刷する', async () => {
    const { wrapper, receiver } = await mountUsage()
    await openUsagePrint(wrapper)

    await savePdf(wrapper)
    await printPaper(wrapper)

    expect(receiver.pdfCalls).toEqual([{ name: '林檎の経理帳_使い方.pdf', orientation: 'portrait' }])
    expect(receiver.printCalls).toEqual([{ orientation: 'portrait' }])
  })

  describe('ページに分けたとき', () => {
    // 紙の本文の高さと行の高さを差し替え、何ページかに分かれるようにする（happy-dom では高さが測れないため）。
    // 本文は 100、行は 30 なので、1ページに3行まで入る
    const BODY_HEIGHT = 100
    const ROW_HEIGHT = 30
    let rects: MockInstance<Element['getBoundingClientRect']>

    beforeEach(() => {
      rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        const height = this.hasAttribute('data-print-body') ? BODY_HEIGHT : this.hasAttribute('data-print-row') ? ROW_HEIGHT : 0
        return new DOMRect(0, 0, 0, height)
      })
    })
    afterEach(() => {
      rects.mockRestore()
    })

    it('全部の行が元の順で1回ずつ出て、2行の題は1ページ目にだけ出る。どのページにもページ番号を出す', async () => {
      const { wrapper } = await mountUsage()
      await openUsagePrint(wrapper)

      const sheets = printedSheets(wrapper)
      expect(sheets.length).toBeGreaterThan(1)
      expect(sheets.flatMap((sheet) => sheet.rows)).toEqual(mockPaperRows('blue'))
      const titles = wrapper.get('[data-print-pages]').findAll('.doc-title')
      expect(titles).toHaveLength(1)
      expect(sheets[0].rows[0]).toBe(PAPER_TITLE.join(''))
      const titleLines = Array.from(titles[0].element.childNodes, (node) => {
        if (node.nodeName === 'BR') return '\n'
        return node.nodeType === Node.TEXT_NODE ? node.textContent : ''
      }).join('').split('\n').map(compact)
      expect(titleLines).toEqual(PAPER_TITLE)
      sheets.forEach((sheet, index) => {
        expect(sheet.text).toBe(`${sheet.rows.join('')}${index + 1}/${sheets.length}`)
      })
    })

    it('見出し・小見出しは、すぐ後ろの行と同じページに出し、ページの最後に残さない。節が変わるたびに改ページはしない', async () => {
      const { wrapper } = await mountUsage()
      await openUsagePrint(wrapper)

      const headings = new Set(mockHeadings('blue'))
      const sheets = printedSheets(wrapper)
      expect(sheets.filter((sheet) => headings.has(sheet.rows.at(-1) ?? ''))).toEqual([])
      // 節の見出し（h2）が、ページの途中から始まるページがある
      const sectionHeadings = new Set(mockTocNames('blue'))
      expect(sheets.some((sheet) => sheet.rows.slice(1).some((row) => sectionHeadings.has(row)))).toBe(true)
    })
  })
})

// ---- 補助元帳・補助残高一覧表・合計残高試算表・年間推移試算表の案内（Issue 旧#50 旧#51 旧#52） ----
// 文章は、人の回答（質問 56c58917・52b32806）で決まった本文。見本との一致は上のテストが見る。ここは、新しい文章が画面と紙に出ることを見る

// 新しい小見出しと、その下の段落（キーは札の文字だけ）
const LEDGER_GUIDE: { heading: string; paragraphs: string[] }[] = [
  {
    heading: '補助元帳',
    paragraphs: [
      '「総勘定元帳・補助元帳」の画面で「補助元帳」を押すと、補助科目ごとの動きと残高が出ます。左の一覧には、補助科目のある勘定科目だけが出ます。「補助科目：」のボタンで、見る補助科目を替えられます。期間の絞り込みと、行をクリックしたときの動きは、総勘定元帳と同じです。',
    ],
  },
  {
    heading: '補助残高一覧表',
    paragraphs: [
      '補助科目のある勘定科目の、補助科目ごとの開始残高・借方・貸方・残高が出ます。補助科目を付けていない仕訳は「（補助科目なし）」の行にまとまります。',
      '補助科目の行を押すか、↑↓で選んでreturnを押すと、同じ期間の補助元帳へ移ります。',
    ],
  },
  {
    heading: '合計残高試算表',
    paragraphs: [
      '勘定科目ごとの残高を、貸借対照表と損益計算書で見られます。損益計算書を「確定申告の欄ごと」に切り替えると、青色申告の年は青色申告決算書の、白色申告の年は収支内訳書の欄ごとの金額が出ます。',
      '勘定科目の行を押すか、↑↓で選んでreturnを押すと、同じ期間の総勘定元帳へ移ります。',
    ],
  },
  {
    heading: '年間推移試算表',
    paragraphs: [
      '貸借対照表と損益計算書を、1月から12月まで並べます。貸借対照表は各月の終わりの残高、損益計算書は各月の増減です。表は横にスクロールでき、勘定科目の列は左に残ります。',
      '勘定科目の行を押すか、↑↓で選んでreturnを押すと、全期間の総勘定元帳へ移ります。',
    ],
  },
]
const CSV_SCOPE =
  '対象は、仕訳日記帳・総勘定元帳・補助元帳・補助残高一覧表・合計残高試算表・訂正・削除の履歴です。年間推移試算表はCSVだけ出せます。この使い方も、印刷とPDFで出せます。'
const LEDGER_SECTION_HEADINGS = ['仕訳日記帳', '総勘定元帳', '補助元帳']
const BALANCE_SECTION_HEADINGS = ['補助残高一覧表', '合計残高試算表', '年間推移試算表']

function paragraphsUnder(section: Element, subheading: string): string[] {
  const children = Array.from(section.children)
  const start = children.findIndex((item) => item.tagName === 'H3' && compact(item.textContent ?? '') === compact(subheading))
  if (start < 0) throw new Error(`小見出し「${subheading}」が無い`)
  const rest = children.slice(start + 1)
  const end = rest.findIndex((item) => item.tagName === 'H3')
  return (end < 0 ? rest : rest.slice(0, end)).filter((item) => item.tagName === 'P').map((item) => compact(item.textContent ?? ''))
}

describe('補助元帳・補助残高一覧表・合計残高試算表・年間推移試算表の案内', () => {
  it.each(['blue', 'white'] as const)('元帳と試算表の小見出しが2つの項目に分かれ、元の段落が出る（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    const names = tocNames(wrapper)
    expect(names[names.indexOf(LEDGER_SECTION) + 1]).toBe(BALANCE_SECTION)

    const ledger = await selectSection(wrapper, LEDGER_SECTION)
    expect(Array.from(ledger.querySelectorAll('h3'), (item) => compact(item.textContent ?? ''))).toEqual(LEDGER_SECTION_HEADINGS)
    expect(paragraphsUnder(ledger, LEDGER_GUIDE[0].heading)).toEqual(LEDGER_GUIDE[0].paragraphs.map(compact))

    const balance = await selectSection(wrapper, BALANCE_SECTION)
    expect(Array.from(balance.querySelectorAll('h3'), (item) => compact(item.textContent ?? ''))).toEqual(BALANCE_SECTION_HEADINGS)
    for (const { heading, paragraphs } of LEDGER_GUIDE.slice(1)) {
      expect(paragraphsUnder(balance, heading)).toEqual(paragraphs.map(compact))
    }
  })

  it('既にある総勘定元帳の段落と、「どちらも、上の「期間」で…」の段落は変えず、補助元帳の案内はその後ろに出る', async () => {
    const { wrapper } = await mountUsage()
    const section = await selectSection(wrapper, LEDGER_SECTION)

    expect(paragraphsUnder(section, '総勘定元帳')).toEqual([
      compact('左の一覧で選んだ勘定科目の動きと残高が出ます。月ごとの合計も出ます。左の欄に名称か KANA を入れると、科目を探せます。'),
      compact('どちらも、上の「期間」で月や決算整理に絞れます。行をクリックすると、入力した画面へ移ります。'),
    ])
  })

  it('新しい段落の ↑ ↓ return は、キーの札（.k）で出す', async () => {
    const { wrapper } = await mountUsage()
    const section = await selectSection(wrapper, BALANCE_SECTION)

    const keys = Array.from(section.querySelectorAll('.k'), (item) => compact(item.textContent ?? ''))
    expect(keys).toEqual(['↑', '↓', 'return', '↑', '↓', 'return', '↑', '↓', 'return'])
  })

  it.each(['blue', 'white'] as const)('「印刷・PDF と CSV」の対象の文が、補助元帳・補助残高一覧表・合計残高試算表・年間推移試算表を含む文になる（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    const section = await selectSection(wrapper, '印刷・PDF と CSV')

    const paragraphs = Array.from(section.children)
      .filter((item) => item.tagName === 'P')
      .map((item) => compact(item.textContent ?? ''))
    expect(paragraphs).toEqual([compact(CSV_SCOPE)])
  })

  it.each(['blue', 'white'] as const)('新しい小見出し・段落・対象の文は、印刷・PDF の紙にも出る（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    await openUsagePrint(wrapper)

    const rows = printedSheets(wrapper).flatMap((sheet) => sheet.rows)
    for (const { heading, paragraphs } of LEDGER_GUIDE) {
      const at = rows.indexOf(compact(heading))
      expect(at).toBeGreaterThanOrEqual(0)
      expect(rows.slice(at + 1, at + 1 + paragraphs.length)).toEqual(paragraphs.map(compact))
    }
    expect(rows).toContain(compact(CSV_SCOPE))
  })
})

// ---- 年度の画面・バックアップの案内（Issue 旧#53 旧#54） ----
// 文章は、人が決めた本文（order の 1）。見本との一致は上のテストが見る。ここは、決まった文章が、決まった所に、画面と紙の両方で出ることを見る

const ACCOUNTS_SECTION = '勘定科目・補助科目を変える'
// 「勘定科目・補助科目を変える」の箇条書きの最後に足す1項目
const ACCOUNTS_ADDED_ITEM = '前の年の帳簿がある年は、前の年を確定するまで、開始残高が前の年の終了残高に自動で合います。その間は、開始残高を手で変えられません。'
const YEAR_SECTION = '1年を締める・翌年の帳簿を作る'
const YEAR_ITEMS = [
  '左のメニューか、上のバーの年の一覧のいちばん下の「繰越・確定」で開きます。',
  'ほかの年の帳簿は、上のバーの年のボタンを押して、一覧から選びます。年の表の「開く」でも開けます。',
  '「翌年（2027年）を作成」を押すと、置く場所と名前を選んで、翌年の帳簿を作ります。作り終えると、翌年の出納帳が開きます。',
  '今年を確定していなくても作れます。あとから今年を修正すると、翌年の開始残高にも反映されます。',
  '「確定する」を押すと、その年は変えられなくなります。入力途中の行が残っている年は、確定できません。',
  '修正が要るときは、「確定を解除」を押します。確定した帳簿を残したいときは、「複製して修正版を作る」を押します。',
  '一覧に翌年の帳簿があるときは、「翌年を作成」は出ません。',
  'ほかの年の帳簿を動かしたときや無くしたときは、表のその年に「見つかりません」と出ます。「選び直す」で、動かした帳簿を選びます。',
  '無くした帳簿は「一覧から外す」で表から外せます。帳簿のファイルは消えません。翌年を外すと、また翌年の帳簿を作れます。',
]
const BACKUP_SECTION = 'バックアップと、この時点に戻す'
// 段落の ⌘S は、キーの札で出す（文字は札の中の文字と同じ）
const BACKUP_PARAGRAPH = '帳簿は、閉じるたびに自動でバックアップが残ります。残しておきたい時点では ⌘S を押します（繰越・確定の画面の「現在の時点を保存」でも同じです）。'
const BACKUP_SUBHEADING = 'この時点に戻す'
const BACKUP_STEPS = [
  '左のメニューの「繰越・確定」を開きます。',
  'バックアップの一覧で、戻したい行の「この時点に戻す」を押します。',
  '確認の窓で「この時点に戻す」を押します。',
]
const BACKUP_NOTES = [
  '戻るのは、開いている年（または「勘定科目などの設定」）だけです。ほかの年を戻すときは、先にその年を開きます。訂正・削除の履歴と伝票番号は、今のまま残ります。',
  '戻す直前の内容も、バックアップに残ります。',
  '確定済みの帳簿は、確定を解除してから戻します。',
]
const KEYS_SECTION = 'キーの一覧'
const SAVE_KEY_ROW = ['どの画面でも', '⌘S', '現在の時点を保存']
const SAVE_PARAGRAPH = '入力した内容は自動で保存され、右上に「保存しました」と時刻が出ます。保存の操作は要りません。「保存できませんでした」と出たときは、その文字にマウスを乗せると理由が出ます。'
// 「データの取り込み」の節（Issue 旧#59 旧#60 の人の回答 ce058ab6 で決まった本文）。2つ目の箇条書きの ⌘Z は、キーの札で出す
const IMPORT_SECTION = 'データの取り込み'
const IMPORT_STEPS = [
  '取り込む年ごとに、新しい帳簿を作って取り込みます。',
  '左のメニューの「データの取り込み」を開き、取り込み元を選んで「ファイルを選ぶ」を押します。',
  '「列を選ぶ」が出たときは、日付・勘定科目・金額などに使う列を選んで「中身を確かめる」を押します。',
  '帳簿に無い勘定科目が出たときは、すべて決めます。',
  '「2025年として取り込む」を押します。年は、開いている帳簿の年です。',
  '「合計残高試算表を見る」を押し、元の帳簿の試算表と見比べます。',
]
const IMPORT_NOTES = [
  '仕訳の CSV と、RingoKeiriTien のテキスト書き出しには、開始残高が入っていません。「勘定科目・補助科目」の「開始残高」に入れます。',
  '取り込んだすぐあとなら、⌘Z か「取り込みを取り消す」で、丸ごと取り消せます。',
]

// 節の中の要素の並び（タグの名前と、空白を除いた文字）。リストは1項目ずつ
function blocksOf(section: Element): string[][] {
  return Array.from(section.children, (block) => {
    const text = (item: Element): string => compact(item.textContent ?? '')
    if (block.tagName === 'OL' || block.tagName === 'UL') return [block.tagName, ...Array.from(block.children, text)]
    return [block.tagName, text(block)]
  })
}

describe('年度の画面・バックアップの案内', () => {
  // 「勘定科目・補助科目を変える」と「1年を締める・翌年の帳簿を作る」の間には、Issue 旧#55〜旧#58 の節が入る（下の「摘要・按分・カード・資産管理台帳の案内」で見る）
  it.each(['blue', 'white'] as const)('「勘定科目・補助科目を変える」の箇条書きの最後に1項目足し、その後ろに「1年を締める・翌年の帳簿を作る」「バックアップと、この時点に戻す」の節が並ぶ（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    const headings = tocNames(wrapper)

    const at = headings.indexOf(compact(ACCOUNTS_SECTION))
    const yearAt = headings.indexOf(compact(YEAR_SECTION))
    expect(at).toBeGreaterThanOrEqual(0)
    expect(yearAt).toBeGreaterThan(at)
    const following =
      filing === 'blue' ? [YEAR_SECTION, BACKUP_SECTION, IMPORT_SECTION, PROCEDURES_SECTION, DEDUCTION_SECTION, KEYS_SECTION] : [YEAR_SECTION, BACKUP_SECTION, IMPORT_SECTION, KEYS_SECTION]
    expect(headings.slice(yearAt)).toEqual(following.map(compact))
    const accounts = await selectSection(wrapper, ACCOUNTS_SECTION)
    const list = accounts.querySelector(':scope > ul')
    if (list === null) throw new Error('「勘定科目・補助科目を変える」に箇条書きが無い')
    expect(list.children).toHaveLength(5)
    expect(compact(list.lastElementChild?.textContent ?? '')).toBe(compact(ACCOUNTS_ADDED_ITEM))
    // 箇条書きの後ろの段落は変えない
    expect(blocksOf(accounts).slice(2)).toEqual([
      ['P', compact('KANA は、入力のときに科目を探すための読みです。半角の英字と数字で入れます。日本語入力がオンのままでも入ります。')],
      ['P', compact('初めから入っている勘定科目は削除できません。')],
    ])
  })

  it.each(['blue', 'white'] as const)('「1年を締める・翌年の帳簿を作る」は、年度の一覧の操作を含む箇条書き（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)

    expect(blocksOf(await selectSection(wrapper, YEAR_SECTION))).toEqual([
      ['H2', compact(YEAR_SECTION)],
      ['UL', ...YEAR_ITEMS.map(compact)],
    ])
  })

  it.each(['blue', 'white'] as const)('「バックアップと、この時点に戻す」は、段落・小見出し「この時点に戻す」・番号付きの3つの手順・3項目の箇条書きの順（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    const section = await selectSection(wrapper, BACKUP_SECTION)

    expect(blocksOf(section)).toEqual([
      ['H2', compact(BACKUP_SECTION)],
      ['P', compact(BACKUP_PARAGRAPH)],
      ['H3', compact(BACKUP_SUBHEADING)],
      ['OL', ...BACKUP_STEPS.map(compact)],
      ['UL', ...BACKUP_NOTES.map(compact)],
    ])
    // ⌘S は、段落の中のキーの札
    expect(Array.from(section.querySelectorAll(':scope > p .k'), (item) => compact(item.textContent ?? ''))).toEqual(['⌘S'])
  })

  it('「キーの一覧」の表に「どの画面でも」「⌘S」「現在の時点を保存」の行があり、⌘S はキーの札で出す', async () => {
    const { wrapper } = await mountUsage()
    const table = await selectSection(wrapper, KEYS_SECTION)

    const rows = Array.from(table.querySelectorAll('tr'), (row) => Array.from(row.children, (cell) => compact(cell.textContent ?? '')))
    expect(rows.filter((row) => row[2] === compact(SAVE_KEY_ROW[2]))).toEqual([SAVE_KEY_ROW.map(compact)])
    const saveRow = Array.from(table.querySelectorAll('tr')).find((row) => compact(row.textContent ?? '').endsWith(compact(SAVE_KEY_ROW[2])))
    expect(Array.from(saveRow?.querySelectorAll('.k') ?? [], (item) => compact(item.textContent ?? ''))).toEqual(['⌘S'])
  })

  it('「画面の見方」の「保存」の段落は、「保存のボタンはありません。」ではなく「保存の操作は要りません。」', async () => {
    const { wrapper } = await mountUsage()
    const section = await selectSection(wrapper, '画面の見方')

    expect(paragraphsUnder(section, '保存')).toEqual([compact(SAVE_PARAGRAPH)])
    expect(textOf(article(wrapper))).not.toContain(compact('保存のボタンはありません。'))
  })

  it.each(['blue', 'white'] as const)('足した文と変えた文は、印刷・PDF の紙にも同じ並びで出る（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    await openUsagePrint(wrapper)
    const rows = printedSheets(wrapper).flatMap((sheet) => sheet.rows)

    // 続いて並ぶ行
    const expectRun = (run: string[]): void => {
      const at = rows.indexOf(run[0])
      expect(at).toBeGreaterThanOrEqual(0)
      expect(rows.slice(at, at + run.length)).toEqual(run)
    }
    expectRun([`・${compact(ACCOUNTS_ADDED_ITEM)}`, compact('KANA は、入力のときに科目を探すための読みです。半角の英字と数字で入れます。日本語入力がオンのままでも入ります。')])
    expectRun([compact(YEAR_SECTION), ...YEAR_ITEMS.map((item) => `・${compact(item)}`), compact(BACKUP_SECTION)])
    expectRun([
      compact(BACKUP_SECTION),
      compact(BACKUP_PARAGRAPH),
      compact(BACKUP_SUBHEADING),
      ...BACKUP_STEPS.map((item, index) => `${index + 1}.${compact(item)}`),
      ...BACKUP_NOTES.map((item) => `・${compact(item)}`),
      compact(IMPORT_SECTION),
    ])
    expect(rows).toContain(SAVE_KEY_ROW.map(compact).join(''))
    expect(rows).toContain(compact(SAVE_PARAGRAPH))
  })
})

// ---- データの取り込みの案内（Issue 旧#59 旧#60） ----
// 見本との一致は上のテストが見る。ここは、決まった文章が、決まった所に、画面と紙の両方で出ることを見る

describe('データの取り込みの案内', () => {
  it.each(['blue', 'white'] as const)('「データの取り込み」は、番号付きの6つの手順と2項目の箇条書きだけで、2つ目の箇条書きの ⌘Z はキーの札（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    const section = await selectSection(wrapper, IMPORT_SECTION)

    expect(blocksOf(section)).toEqual([
      ['H2', compact(IMPORT_SECTION)],
      ['OL', ...IMPORT_STEPS.map(compact)],
      ['UL', ...IMPORT_NOTES.map(compact)],
    ])
    expect(keysIn(section)).toEqual(['⌘Z'])
    const notes = section.querySelectorAll(':scope > ul > li')
    expect(keysIn(notes[1])).toEqual(['⌘Z'])
  })

  it.each(['blue', 'white'] as const)('「データの取り込み」は、「バックアップと、この時点に戻す」のすぐ次に、1回だけ出る（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    const headings = tocNames(wrapper)

    expect(headings.filter((heading) => heading === compact(IMPORT_SECTION))).toHaveLength(1)
    expect(headings[headings.indexOf(compact(BACKUP_SECTION)) + 1]).toBe(compact(IMPORT_SECTION))
  })

  it.each(['blue', 'white'] as const)('「データの取り込み」の文は、印刷・PDF の紙にも同じ並びで出て、⌘Z は紙の印（.mark）（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    await openUsagePrint(wrapper)
    const rows = printedSheets(wrapper).flatMap((sheet) => sheet.rows)

    const run = [
      compact(IMPORT_SECTION),
      ...IMPORT_STEPS.map((item, index) => `${index + 1}.${compact(item)}`),
      ...IMPORT_NOTES.map((item) => `・${compact(item)}`),
      compact(filing === 'blue' ? PROCEDURES_SECTION : KEYS_SECTION),
    ]
    const at = rows.indexOf(run[0])
    expect(at).toBeGreaterThanOrEqual(0)
    expect(rows.slice(at, at + run.length)).toEqual(run)
    const undoRow = Array.from(wrapper.get('[data-print-pages]').element.querySelectorAll('[data-print-row]')).find(
      (row) => compact(row.textContent ?? '') === `・${compact(IMPORT_NOTES[1])}`,
    )
    if (undoRow === undefined) throw new Error('紙に、取り消しの箇条書きの行が無い')
    expect(Array.from(undoRow.querySelectorAll('.mark'), (item) => compact(item.textContent ?? ''))).toEqual(['⌘Z'])
  })
})

// ---- 摘要・按分・カード・資産管理台帳の案内（Issue 旧#55 旧#56 旧#57 旧#58） ----
// 文章は、人の回答（a3c614e1）で決まった本文（order の 1）。見本との一致は上のテストが見る。ここは、決まった文章が、決まった所に、画面と紙の両方で出ることを見る

const DESCRIPTION_PICK_SECTION = '科目と摘要を選ぶ'
// 「科目と摘要を選ぶ」の箇条書きの、最後の3項目
const DESCRIPTION_PICK_LAST = '摘要は、その科目で前に使ったものが候補に出ます。'
const DESCRIPTION_PICK_ADDED = 'よく使う摘要は、「摘要」の画面で KANA を付けて登録できます。登録した摘要は、KANA でも名前でも候補に出ます。'
const DESCRIPTION_PICK_PARTNER = '取引先で検索できるように、摘要に取引先の名前を入れます。'
const DESCRIPTIONS_SECTION = '摘要を登録する'
const DESCRIPTIONS_ITEMS = [
  '「摘要を追加」を押して、摘要と KANA を入れます。',
  '摘要と KANA は、押すと変えられます。変えても、前に入れた仕訳の摘要は変わりません。',
  'いらなくなった摘要は「削除」で消せます。',
]
const CASHBOOK_SECTION = '出納帳に入力する'
const ALLOCATION_SUBHEADING = '按分'
// 段落の % は、キーの札で出す（文字は札の中の文字と同じ）
const ALLOCATION_PARAGRAPH = '経費の行では、支出の欄の「按分」を押すか、摘要のほかの欄で % のキーを押すと、事業用の割合を入れられます。支出には払った全額を入れます。私用の分は、事業主貸に分けて入ります。'
const BULK_SECTION = '按分一括で私用の分を分ける'
const BULK_ITEMS = [
  '左のメニューの「按分一括」で、勘定科目・補助科目と、事業用の割合を入れます。',
  '年の途中は、今の時点の金額が出ます。帳簿を確定すると、12月31日の決算整理の仕訳として帳簿に入ります。',
  'ここに登録した勘定科目・補助科目は、出納帳で個別に按分できません。',
  '資産に事業割合を入れた減価償却費は、按分一括では按分しません。',
]
const CARD_SECTION = 'カードの利用を入れる'
// 4つ目の項目の ⌘⌫ は、キーの札で出す
const CARD_ITEMS = [
  'はじめに「カードの設定」で、締め日・支払日・引き落とし口座を登録します。',
  'カードの画面では、利用日・勘定科目・摘要・金額を入れると、利用した日の仕訳と、引き落とし日の仕訳が自動で入ります。',
  '引き落とし日は、締め日と支払日から計算します。土日祝と年末年始（12月31日〜1月3日）は、設定に合わせて前後の平日にずれます。行の引き落とし日を押すと、手で修正できます。',
  '番号のある行の欄を空にして離れると、入力途中の行として残ります。行を消すときは、⌘⌫ を押します。',
  '翌年に払う分の引き落としは、翌年の帳簿に入ります。前の年に合わせられないときは、繰越・確定の画面に理由が出ます。',
]
const ASSETS_SECTION = '資産管理台帳'
const ASSETS_ITEMS = [
  '10万円以上のパソコンや車など、何年かに分けて経費にするものを登録します。',
  '取得価額が10万円未満のものは、ここに登録せずに経費で入れます（貸し付けに使うものを除く）。',
  '追加すると、12月31日の仕訳が自動で帳簿に入ります。',
  '翌年の帳簿を作ったあとに前の年の資産を修正しても、翌年の資産は自動では変わりません。知らせが出たら、「修正」を押して「期首の帳簿価額」で修正します。',
]
const ALLOCATION_KEY_ROW = ['出納帳', '%', '按分の割合の欄を開く（摘要のほかの欄で）']
// 「事務手続の書類を作る」の本文
const PROCEDURES_BLOCKS = [
  ['H2', PROCEDURES_SECTION],
  ['P', '青色申告特別控除の最高額（75万円）に必要な優良な電子帳簿のための書類です。'],
  ['OL', 'いつから適用するか・担当者・入力の期限・帳簿の保存場所を入れて、「保存」を押します。', '「PDF保存」か「印刷」で出せます。'],
  ['P', '途中から内容が変わるときは「次の書類を作る」を押します。前の書類は残ります。書き間違いは「修正」で変えます。'],
]
const DEDUCTION_BLOCKS = [
  ['H2', DEDUCTION_SECTION],
  ['H3', '2027年以降の青色申告特別控除の種類'],
  ['TABLE', '控除額条件最高75万円期限内に e-Tax で申告し、優良な電子帳簿を備え、税務署に届出書を出す最高65万円期限内に e-Tax で申告する最高10万円紙で申告する、または期限に遅れて申告する'],
  ['H3', '優良な電子帳簿の条件'],
  ['P', 'このアプリは条件に合わせて作っています。JIIMA の認証は受けていません。'],
  ['UL', '訂正や削除の履歴が残る', '帳簿どうしのつながりが分かる', '日付・金額・取引先で検索できる'],
  ['H3', '75万円の控除を受けるためにすること'],
  ['UL', '事務手続の書類を1月1日までに保存する（過ぎてから作った場合に控除を受けられるかは、税務署に確かめてください）', '1月1日の分からこのアプリで帳簿を付ける', '取引先で検索できるように、摘要に取引先の名前を入れる', '取引から2か月以内に入力する（国税庁「電子帳簿保存法一問一答」令和8年7月版の問29）'],
]

// 節の中の要素のキーの札の文字
function keysIn(element: Element): string[] {
  return Array.from(element.querySelectorAll('.k'), (item) => compact(item.textContent ?? ''))
}

describe('摘要・按分・カード・資産管理台帳の案内', () => {
  it.each(['blue', 'white'] as const)('「科目と摘要を選ぶ」の箇条書きの最後（「摘要は、その科目で前に使ったものが候補に出ます。」の次）に、KANA の登録の1項目を足し、ほかは変えない（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    const section = await selectSection(wrapper, DESCRIPTION_PICK_SECTION)

    const blocks = blocksOf(section)
    expect(blocks.map((block) => block[0])).toEqual(['H2', 'UL', 'H3', 'OL'])
    const items = blocks[1].slice(1)
    expect(items).toHaveLength(6)
    expect(items.slice(-3)).toEqual([compact(DESCRIPTION_PICK_LAST), compact(DESCRIPTION_PICK_ADDED), compact(DESCRIPTION_PICK_PARTNER)])
    expect(blocks[2]).toEqual(['H3', compact('無い補助科目を追加する')])
  })

  it.each(['blue', 'white'] as const)('「勘定科目・補助科目を変える」のすぐ次に「摘要を登録する」の節があり、決まった3項目の箇条書きだけ（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    const headings = tocNames(wrapper)

    expect(headings[headings.indexOf(compact(ACCOUNTS_SECTION)) + 1]).toBe(compact(DESCRIPTIONS_SECTION))
    expect(blocksOf(await selectSection(wrapper, DESCRIPTIONS_SECTION))).toEqual([
      ['H2', compact(DESCRIPTIONS_SECTION)],
      ['UL', ...DESCRIPTIONS_ITEMS.map(compact)],
    ])
  })

  it.each(['blue', 'white'] as const)('「出納帳に入力する」の最後に、小見出し「按分」と段落が出て、段落の % はキーの札（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    const section = await selectSection(wrapper, CASHBOOK_SECTION)

    const blocks = blocksOf(section)
    expect(blocks.slice(-2)).toEqual([
      ['H3', compact(ALLOCATION_SUBHEADING)],
      ['P', compact(ALLOCATION_PARAGRAPH)],
    ])
    // 前からある小見出しは、按分の前に残る
    expect(blocks.filter((block) => block[0] === 'H3').map((block) => block[1])).toEqual(['欄を空のまま tab を押す', '「振伝」の行', ALLOCATION_SUBHEADING].map(compact))
    const last = section.lastElementChild
    if (last === null) throw new Error('「出納帳に入力する」が空')
    expect(keysIn(last)).toEqual(['%'])
  })

  it.each(['blue', 'white'] as const)('「按分一括で私用の分を分ける」は決まった4項目の箇条書きだけで、そのすぐ次に「カードの利用を入れる」の5項目の箇条書きが並ぶ。⌘⌫ はキーの札（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    const headings = tocNames(wrapper)

    expect(blocksOf(await selectSection(wrapper, BULK_SECTION))).toEqual([
      ['H2', compact(BULK_SECTION)],
      ['UL', ...BULK_ITEMS.map(compact)],
    ])
    expect(headings[headings.indexOf(compact(BULK_SECTION)) + 1]).toBe(compact(CARD_SECTION))
    const card = await selectSection(wrapper, CARD_SECTION)
    expect(blocksOf(card)).toEqual([
      ['H2', compact(CARD_SECTION)],
      ['UL', ...CARD_ITEMS.map(compact)],
    ])
    expect(keysIn(card)).toEqual(['⌘⌫'])
    const fourth = card.querySelectorAll(':scope > ul > li')[3]
    expect(keysIn(fourth)).toEqual(['⌘⌫'])
  })

  it.each(['blue', 'white'] as const)('「1年を締める・翌年の帳簿を作る」のすぐ前に「資産管理台帳」の節があり、決まった4項目の箇条書きだけ（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    const headings = tocNames(wrapper)

    expect(headings[headings.indexOf(compact(YEAR_SECTION)) - 1]).toBe(compact(ASSETS_SECTION))
    expect(blocksOf(await selectSection(wrapper, ASSETS_SECTION))).toEqual([
      ['H2', compact(ASSETS_SECTION)],
      ['UL', ...ASSETS_ITEMS.map(compact)],
    ])
  })

  it('新しい節は、「勘定科目・補助科目を変える」と「1年を締める・翌年の帳簿を作る」の間に、どれも1回ずつ出る', async () => {
    const { wrapper } = await mountUsage()
    const headings = tocNames(wrapper)

    const between = headings.slice(headings.indexOf(compact(ACCOUNTS_SECTION)) + 1, headings.indexOf(compact(YEAR_SECTION)))
    expect([...between].sort()).toEqual([DESCRIPTIONS_SECTION, BULK_SECTION, CARD_SECTION, ASSETS_SECTION].map(compact).sort())
  })

  it('「キーの一覧」の表に「出納帳」「%」「按分の割合の欄を開く（摘要のほかの欄で）」の行が1つあり、% はキーの札。「出納帳」の行は続けて並ぶ', async () => {
    const { wrapper } = await mountUsage()
    const table = await selectSection(wrapper, KEYS_SECTION)

    const rowElements = Array.from(table.querySelectorAll('tr'))
    const rows = rowElements.map((row) => Array.from(row.children, (cell) => compact(cell.textContent ?? '')))
    expect(rows.filter((row) => row[2] === compact(ALLOCATION_KEY_ROW[2]))).toEqual([ALLOCATION_KEY_ROW.map(compact)])
    const allocationRow = rowElements[rows.findIndex((row) => row[2] === compact(ALLOCATION_KEY_ROW[2]))]
    expect(keysIn(allocationRow)).toEqual(['%'])
    const cashbookAt = rows.flatMap((row, index) => (row[0] === '出納帳' ? [index] : []))
    expect(cashbookAt).toHaveLength(2)
    expect(cashbookAt[1] - cashbookAt[0]).toBe(1)
  })

  it('「事務手続の書類を作る」の本文が出る（青色申告の年度）', async () => {
    const { wrapper } = await mountUsage('blue')

    expect(blocksOf(await selectSection(wrapper, PROCEDURES_SECTION))).toEqual(PROCEDURES_BLOCKS.map((block) => block.map(compact)))
    expect(tocNames(wrapper).slice(-3)).toEqual([PROCEDURES_SECTION, DEDUCTION_SECTION, KEYS_SECTION])
    expect(blocksOf(await selectSection(wrapper, DEDUCTION_SECTION))).toEqual(DEDUCTION_BLOCKS.map((block) => block.map(compact)))
  })

  it('「青色申告特別控除を受けるためには」の「事務手続の書類」を押すと、書類の画面が開く', async () => {
    const { wrapper } = await mountUsage('blue')
    await selectSection(wrapper, DEDUCTION_SECTION)

    await click(clickableByName(article(wrapper), '事務手続の書類'))

    expect(textOf(wrapper.get('main h1'))).toBe('事務手続の書類')
  })

  it.each(['blue', 'white'] as const)('足した節・項目・段落は、印刷・PDF の紙にも同じ並びで出る（%s）', async (filing) => {
    const { wrapper } = await mountUsage(filing)
    await openUsagePrint(wrapper)
    const rows = printedSheets(wrapper).flatMap((sheet) => sheet.rows)

    const expectRun = (run: string[]): void => {
      const at = rows.indexOf(run[0])
      expect(at).toBeGreaterThanOrEqual(0)
      expect(rows.slice(at, at + run.length)).toEqual(run)
    }
    const bullets = (items: string[]): string[] => items.map((item) => `・${compact(item)}`)
    expectRun([`・${compact(DESCRIPTION_PICK_LAST)}`, `・${compact(DESCRIPTION_PICK_ADDED)}`, `・${compact(DESCRIPTION_PICK_PARTNER)}`, compact('無い補助科目を追加する')])
    expectRun([compact(ALLOCATION_SUBHEADING), compact(ALLOCATION_PARAGRAPH), compact(DESCRIPTION_PICK_SECTION)])
    expectRun([compact(DESCRIPTIONS_SECTION), ...bullets(DESCRIPTIONS_ITEMS)])
    expectRun([compact(BULK_SECTION), ...bullets(BULK_ITEMS), compact(CARD_SECTION), ...bullets(CARD_ITEMS)])
    expectRun([compact(ASSETS_SECTION), ...bullets(ASSETS_ITEMS), compact(YEAR_SECTION)])
    expect(rows).toContain(ALLOCATION_KEY_ROW.map(compact).join(''))
    // 薄い文字の根拠は、紙でも項目のすぐ後ろに続く
    expect(rows.includes(`・${compact('取引から2か月以内に入力する（国税庁「電子帳簿保存法一問一答」令和8年7月版の問29）')}`)).toBe(filing === 'blue')
  })
})

describe('見本（docs/design/Tsukaikata.dc.html）の節の ID', () => {
  it('左の項目の aria-controls と、本文の節の id が、同じ並びで1つずつ対応する', () => {
    const { toc: mockToc, article: mockArticle } = readMock()

    const controls = Array.from(mockToc.querySelectorAll('button'), (item) => item.getAttribute('aria-controls'))
    const ids = Array.from(mockArticle.querySelectorAll(':scope > section'), (section) => section.id)
    expect(controls).toEqual(ids)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('見本を開いたときは最初の項目だけを表示する', () => {
    const { toc: mockToc, article: mockArticle } = readMock()

    expect(Array.from(mockArticle.querySelectorAll('section:not([hidden])'), (section) => section.id)).toEqual(['u1'])
    expect(Array.from(mockToc.querySelectorAll('button.on[aria-current="true"]'), (button) => button.getAttribute('aria-controls'))).toEqual(['u1'])
  })

  it('節の ID は、使い方の文章（usageGuide.ts）と見本で同じで、u1 から順に1つずつ振ってある', () => {
    const { article: mockArticle } = readMock()
    const mockIds = Array.from(mockArticle.querySelectorAll(':scope > section'), (section) => section.id)
    const mockHeadingNames = Array.from(mockArticle.querySelectorAll(':scope > section > h2'), (item) => compact(item.textContent ?? ''))
    const sections = usageSectionsOf({ filing: 'blue' })

    expect(sections.map((section) => section.id)).toEqual(sections.map((_, index) => `u${index + 1}`))
    expect(sections.map((section) => section.id)).toEqual(mockIds)
    expect(sections.map((section) => compact(section.heading))).toEqual(mockHeadingNames)
  })

  it('白色申告の年度で除く節は、見出しが「事務手続の書類を作る」の節だけ', () => {
    const blue = usageSectionsOf({ filing: 'blue' }).map((section) => section.heading)
    const white = usageSectionsOf({ filing: 'white' }).map((section) => section.heading)

    expect(white).toEqual(blue.filter((heading) => !BLUE_ONLY_SECTIONS.includes(heading)))
    expect(blue).toContain(PROCEDURES_SECTION)
    // 「事務手続の書類を作る」の前に足した「データの取り込み」は、白色申告の年度でも残る
    expect(white).toContain(IMPORT_SECTION)
  })
})

// ---- 外のものを読まない ----

describe('外のものを読まない', () => {
  it.each([PAGE_PATH, '../../src/components/usageGuide.ts'])('%s に、外の URL・フォント・画像を読む書き方が無い', (path) => {
    expect(sourceOf(path).match(/https?:\/\/|url\(|@import|@font-face|<img|<link|<iframe/gi) ?? []).toEqual([])
  })
})
