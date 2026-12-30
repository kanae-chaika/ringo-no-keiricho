import { describe, expect, it } from 'vitest'
import { createOfficeFile, createYearFile, parseOfficeFile, parseYearFile, serializeOfficeFile, serializeYearFile, validateOfficeFile, validateYearFile } from '@core/io'
import { OFFICE_FILE_FORMAT, SAVE_FORMAT_VERSION, YEAR_FILE_FORMAT, createId, createInitialAccounts } from '@core/model'
import type { OfficeFile } from '@core/model'
import { createSampleOffice } from './fixtures/sampleBook'
import { expectOk } from './fixtures/issues'

// order「4. 新しい帳簿を作る」。今の日時や乱数は引数で受け取る。

const NOW = '2026-12-10T09:30:00+09:00'
const DEVICE_ID = 'd_4h8s2k9w1m3p'

// 決まった並びの値を返す乱数（呼ぶたびに新しく作る）
function sequenceRandom(): () => number {
  let i = 0
  return () => {
    i += 1
    return (i * 7 % 36) / 36
  }
}

function newOffice(): OfficeFile {
  const input = { name: '新しい見本の事業所', year: 2026, deviceId: DEVICE_ID, now: NOW, random: sequenceRandom() }
  return createOfficeFile(input)
}

describe('createOfficeFile', () => {
  it('作った値は検査を通る', () => {
    expect(validateOfficeFile(newOffice())).toEqual([])
  })

  it('科目は createInitialAccounts() の112件', () => {
    const office = newOffice()
    expect(office.accounts).toHaveLength(112)
    expect(office.accounts).toEqual(createInitialAccounts())
  })

  it('ファイルの項目に、渡した名前・端末の ID・日時が入る', () => {
    const office = newOffice()
    expect(office.format).toBe(OFFICE_FILE_FORMAT)
    expect(office.version).toBe(SAVE_FORMAT_VERSION)
    expect(office.revision).toBe(1)
    expect(office.savedAt).toBe(NOW)
    expect(office.savedBy).toBe(DEVICE_ID)
    expect(office.name).toBe('新しい見本の事業所')
  })

  it('事業所の ID は渡した乱数で createId(office) が作るもの', () => {
    expect(newOffice().id).toBe(createId('office', sequenceRandom()))
    expect(newOffice().id).toMatch(/^o_[0-9a-z]{12}$/)
  })

  it('作った年度だけを自分のフォルダとして書く', () => {
    expect(JSON.parse(serializeOfficeFile(newOffice())).years).toEqual([{ year: 2026, folder: '.' }])
  })

  it('摘要・よく使う仕訳・カード・按分の一覧は空', () => {
    const office = newOffice()
    expect(office.descriptions).toEqual([])
    expect(office.bookmarks).toEqual([])
    expect(office.cards).toEqual([])
    expect(office.allocations).toEqual([])
  })

  it('同じ引数なら同じ値になる', () => {
    expect(newOffice()).toEqual(newOffice())
  })

  it('書き出して読み込むと同じ値に戻る', () => {
    const office = newOffice()
    expect(expectOk(parseOfficeFile(serializeOfficeFile(office)))).toEqual(office)
  })
})

describe('createYearFile', () => {
  it.each(['blue', 'white'] as const)('作った値は検査を通る（%s）', (filing) => {
    const year = createYearFile({ office: newOffice(), year: 2027, filing, deviceId: DEVICE_ID, now: NOW })
    expect(validateYearFile(year)).toEqual([])
    expect(year.filing).toBe(filing)
  })

  it('補助科目・カード・按分のある事業所から作っても検査を通る', () => {
    const year = createYearFile({ office: createSampleOffice(), year: 2025, filing: 'blue', deviceId: DEVICE_ID, now: NOW })
    expect(validateYearFile(year)).toEqual([])
  })

  it('科目は112件で、事業所の科目に opening 0 を足したもの', () => {
    const office = newOffice()
    const year = createYearFile({ office, year: 2027, filing: 'blue', deviceId: DEVICE_ID, now: NOW })
    expect(year.accounts).toHaveLength(112)
    expect(year.accounts).toEqual(office.accounts.map((account) => ({ ...account, opening: 0, subAccounts: [] })))
  })

  it('補助科目にも opening 0 を足す。年度の科目の opening は全部0', () => {
    const office = createSampleOffice()
    const year = createYearFile({ office, year: 2025, filing: 'blue', deviceId: DEVICE_ID, now: NOW })
    expect(year.accounts.every((account) => account.opening === 0)).toBe(true)
    expect(year.accounts.flatMap((account) => account.subAccounts).every((sub) => sub.opening === 0)).toBe(true)
    expect(year.accounts.map((account) => account.subAccounts.map(({ opening: _, ...sub }) => sub))).toEqual(
      office.accounts.map((account) => account.subAccounts),
    )
  })

  it('年度の項目: 事業所・年・状態・開始残高の決まり方', () => {
    const office = createSampleOffice()
    const year = createYearFile({ office, year: 2025, filing: 'white', deviceId: DEVICE_ID, now: NOW })
    expect(year.format).toBe(YEAR_FILE_FORMAT)
    expect(year.version).toBe(SAVE_FORMAT_VERSION)
    expect(year.revision).toBe(1)
    expect(year.savedAt).toBe(NOW)
    expect(year.savedBy).toBe(DEVICE_ID)
    expect(year.officeId).toBe(office.id)
    expect(year.officeName).toBe(office.name)
    expect(year.year).toBe(2025)
    expect(year.revisionOf).toBeNull()
    expect(year.status).toBe('open')
    expect(year.closedAt).toBeNull()
    expect(year.opening).toEqual({ mode: 'manual', from: null, fromRevision: null })
    expect(year.vouchers).toEqual([])
    expect(year.cardUses).toEqual([])
    expect(year.assets).toEqual([])
  })

  it('渡した事業所のファイルの値を書き換えない', () => {
    const office = createSampleOffice()
    createYearFile({ office, year: 2025, filing: 'blue', deviceId: DEVICE_ID, now: NOW })
    expect(office).toEqual(createSampleOffice())
  })

  it('作った年度の科目を書き換えても、事業所の科目は変わらない', () => {
    const office = createSampleOffice()
    const year = createYearFile({ office, year: 2025, filing: 'blue', deviceId: DEVICE_ID, now: NOW })
    year.accounts[3].subAccounts[0].name = '書き換えた名前'
    year.accounts[0].name = '書き換えた名前'
    expect(office).toEqual(createSampleOffice())
  })

  it('書き出して読み込むと同じ値に戻る', () => {
    const year = createYearFile({ office: createSampleOffice(), year: 2025, filing: 'blue', deviceId: DEVICE_ID, now: NOW })
    expect(expectOk(parseYearFile(expectOk(serializeYearFile(year))))).toEqual(year)
  })
})
