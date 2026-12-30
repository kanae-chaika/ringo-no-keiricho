import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseOfficeFile, parseYearFile, serializeOfficeFile, serializeYearFile } from '@core/io'
import { createInitialAccounts } from '@core/model'
import type { SubAccount } from '@core/model'
import { expectOk } from './fixtures/issues'

// 保存形式.md の3章・4章の JSON の例そのものを、読み込んで書き出した結果を確かめる。
// 〔版2〕と書いていない例は版1のものなので、読み込むと版2に直る。書き出した内容は、例に版2のキーを足したものになる。
// 例は書き写さず、テストの中で文書を読んで該当のコードブロックを取り出す。
// 書き写すと、文書の例が変わってもテストが古い例のまま通ってしまうため。
const FORMAT_DOC = readFileSync(new URL('../docs/requirements/保存形式.md', import.meta.url), 'utf8')

const HEADING = /^#{1,6}\s/
const JSON_FENCE = '```json'
const FENCE = '```'

// 見出しが headingPrefix で始まる節の、最初の ```json ブロックの中身を返す。
// 次の見出しまでにブロックが無ければ、別の節の例を拾わないよう例外にする。
function jsonExampleOf(headingPrefix: string): string {
  const lines = FORMAT_DOC.split('\n')
  const headingIndex = lines.findIndex((line) => HEADING.test(line) && line.startsWith(headingPrefix))
  if (headingIndex === -1) throw new Error(`保存形式.md に見出し「${headingPrefix}」が無い`)
  for (let index = headingIndex + 1; index < lines.length; index += 1) {
    const line = lines[index]
    if (HEADING.test(line)) break
    if (line.trim() !== JSON_FENCE) continue
    const end = lines.findIndex((candidate, candidateIndex) => candidateIndex > index && candidate.trim() === FENCE)
    if (end === -1) throw new Error(`「${headingPrefix}」の JSON のブロックが閉じていない`)
    return lines.slice(index + 1, end).join('\n')
  }
  throw new Error(`「${headingPrefix}」の節に JSON の例が無い`)
}

function exampleValue(headingPrefix: string): Record<string, unknown> {
  return JSON.parse(jsonExampleOf(headingPrefix)) as Record<string, unknown>
}

// 例どうしの ID のつながりを合わせるために足す科目。値は初期データ（勘定科目の初期データ.md）の科目をそのまま使う。
// 版1の例に入れるので、版2で足すキー（formLine）は外す。
function initialAccount(id: string, subAccounts: SubAccount[] = []): Record<string, unknown> {
  const account = createInitialAccounts().find((candidate) => candidate.id === id)
  if (account === undefined) throw new Error(`初期データに科目 ${id} が無い`)
  const version1: Record<string, unknown> = { ...account, subAccounts }
  delete version1.formLine
  return version1
}

// 年度の科目は開始残高を持つ。足す科目は架空の値として、科目も補助科目も 0 にする。
function withZeroOpening(account: Record<string, unknown>): Record<string, unknown> {
  const subAccounts = account.subAccounts as SubAccount[]
  return { ...account, opening: 0, subAccounts: subAccounts.map((sub) => ({ ...sub, opening: 0 })) }
}

// 例に出てくる勘定科目の、版2に直したあとの確定申告の欄（勘定科目の初期データ.md の8章）。貸借対照表の勘定科目は null。
const FORM_LINE_BY_ACCOUNT_ID: Record<string, string | null> = {
  k_004: null,
  k_032: null,
  k_048: null,
  k_083: 'communication',
  k_094: 'rent',
}

function withFormLine(accounts: unknown): Record<string, unknown>[] {
  return (accounts as Record<string, unknown>[]).map((account) => {
    const id = account.id as string
    if (!(id in FORM_LINE_BY_ACCOUNT_ID)) throw new Error(`確定申告の欄を決めていない勘定科目 ${id}`)
    return { ...account, formLine: FORM_LINE_BY_ACCOUNT_ID[id] }
  })
}

// 版1の office.json を版2に直した内容（保存形式.md の2章「版1のファイルを版2に直すとき」）。
function officeAsVersion2(office: Record<string, unknown>): Record<string, unknown> {
  return { ...office, version: 2, accounts: withFormLine(office.accounts), procedures: [] }
}

// 版1のその年の帳簿のファイルを版2に直した内容。例の伝票はどれも確定した伝票で、enteredAt は createdAt の値になる。
function yearAsVersion2(year: Record<string, unknown>): Record<string, unknown> {
  const vouchers = year.vouchers as Record<string, unknown>[]
  const cardUses = year.cardUses as Record<string, unknown>[]
  const assets = year.assets as Record<string, unknown>[]
  return {
    ...year,
    version: 2,
    lastVoucherNo: Math.max(0, ...vouchers.map((voucher) => voucher.no as number)),
    history: [],
    accounts: withFormLine(year.accounts),
    vouchers: vouchers.map((voucher) => ({ ...voucher, enteredAt: voucher.createdAt, businessPercent: null })),
    cardUses: cardUses.map((cardUse) => ({ ...cardUse, businessPercent: null })),
    assets: assets.map((asset) => ({ ...asset, assetType: null })),
  }
}

function roundTripOffice(text: string): unknown {
  return JSON.parse(serializeOfficeFile(expectOk(parseOfficeFile(text))))
}

function roundTripYear(text: string): unknown {
  return JSON.parse(expectOk(serializeYearFile(expectOk(parseYearFile(text)))))
}

describe('保存形式.md の例の取り出し', () => {
  it('3章と4章のファイル全体の例が、それぞれのファイルの format を持つ', () => {
    expect(exampleValue('## 3. ').format).toBe('ringo-no-keiricho/office')
    expect(exampleValue('## 4. ').format).toBe('ringo-no-keiricho/year')
  })

  it('JSON の例が無い節（4.5）では、次の節の例を拾わずに例外になる', () => {
    expect(() => jsonExampleOf('### 4.5 ')).toThrow('JSON の例が無い')
  })
})

describe('保存形式.md のファイル全体の例の往復', () => {
  it('3章の office.json の例（版1）を読み込んで書き出すと、例に版2のキーを足した内容になる', () => {
    const text = jsonExampleOf('## 3. ')
    expect(roundTripOffice(text)).toStrictEqual(officeAsVersion2(JSON.parse(text)))
  })

  it('4章のその年の帳簿のファイルの例（版1）を読み込んで書き出すと、例に版2のキーを足した内容になる', () => {
    const text = jsonExampleOf('## 4. ')
    expect(roundTripYear(text)).toStrictEqual(yearAsVersion2(JSON.parse(text)))
  })
})

describe('保存形式.md の要素の例を入れたファイルの往復', () => {
  it('3.1〜3.5の例を office.json の例の配列に入れて読み込んで書き出すと、版2のキーを足した内容になる', () => {
    const office = exampleValue('## 3. ')
    office.accounts = [
      exampleValue('### 3.1 '),
      // 3.3 のブックマークの借方と 3.5 の按分が参照する科目（地代家賃）。3.1 の例に無いので足す。
      initialAccount('k_094'),
      // 3.4 のカードの unpaidSubAccountId が参照する、未払金の補助科目。3.1 の例に無いので足す。
      initialAccount('k_048', [{ id: 's_7q2w5e8r1t4y', name: 'Aカード', kana: 'ACARD', visible: true }]),
    ]
    office.descriptions = [exampleValue('### 3.2 ')]
    office.bookmarks = [exampleValue('### 3.3 ')]
    office.cards = [exampleValue('### 3.4 ')]
    office.allocations = [exampleValue('### 3.5 ')]
    const text = JSON.stringify(office)

    expect(roundTripOffice(text)).toStrictEqual(officeAsVersion2(JSON.parse(text)))
  })

  it('3.6の事務手続の書類の例を版2の office.json に入れて読み込んで書き出すと、同じ内容に戻る', () => {
    const office = officeAsVersion2(exampleValue('## 3. '))
    office.procedures = [exampleValue('### 3.6 ')]
    const text = JSON.stringify(office)

    expect(roundTripOffice(text)).toStrictEqual(JSON.parse(text))
  })

  it('4.2〜4.6の例をその年の帳簿のファイルの例の配列に入れて読み込んで書き出すと、版2のキーを足した内容になる', () => {
    const year = exampleValue('## 4. ')
    year.accounts = [
      exampleValue('### 4.2 '),
      // 4.3 の伝票の借方と 4.4 のカードの利用が参照する科目（通信費）と補助科目（電話）。4.2 の例に無いので足す。
      // 名前は伝票の例と同じにする。書き出しは科目の一覧から名前を書き直すため、違うと往復で一致しない。
      withZeroOpening(initialAccount('k_083', [{ id: 's_9a3s7d1f5g2h', name: '電話', kana: 'DENWA', visible: true }])),
      // 按分（3.5 の例）が参照する科目（地代家賃）。4.2 の例に無いので足す。
      withZeroOpening(initialAccount('k_094')),
      // 4.6 の資産が参照する科目（工具器具備品）。4.2 の例に無いので足す。
      withZeroOpening(initialAccount('k_032')),
    ]
    year.vouchers = [exampleValue('### 4.3 ')]
    year.cardUses = [exampleValue('### 4.4 ')]
    // 4.5 には JSON の例が無く「項目は office.json の allocations（3.5）と同じ」とあるので、3.5 の例を使う。
    year.allocations = [exampleValue('### 3.5 ')]
    year.assets = [exampleValue('### 4.6 ')]
    const text = JSON.stringify(year)

    expect(roundTripYear(text)).toStrictEqual(yearAsVersion2(JSON.parse(text)))
  })
})
