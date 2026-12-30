// 振替伝票とブックマークの操作（store）のテストで使う、見本の帳簿を開いたところまでの用意。
// 見本の帳簿（tests/fixtures/sampleBook.ts）には、7種類の kind の伝票・補助科目・ブックマークがある。
import { parseOfficeFile, parseYearFile, serializeOfficeFile, serializeYearFile } from '@core/io'
import type { OfficeFile, YearFile } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import { createLedgerStore } from '../../src/stores/ledger'
import { SAMPLE_DEVICE_ID, SAMPLE_OFFICE_NAME, SAMPLE_YEAR, createSampleOffice, createSampleYear } from '../fixtures/sampleBook'
import { createTestStorage, sequenceRandom } from './support'

const ID_CHARS = '0123456789abcdefghijklmnopqrstuvwxyz'

// createId が suffix を作る乱数の並び
function randomsForId(suffix: string): number[] {
  return [...suffix].map((char) => (ID_CHARS.indexOf(char) + 0.5) / ID_CHARS.length)
}

export type SampleLedgerOptions = {
  // 開く前に、見本のファイルに入れておく変更
  editYear?: (year: YearFile) => YearFile
  editOffice?: (office: OfficeFile) => OfficeFile
}

export async function setupSampleLedger(options: SampleLedgerOptions = {}) {
  const storage = createTestStorage()
  const fallback = sequenceRandom()
  let forced: number[] = []
  let current = new Date('2024-12-12T09:30:00+09:00')
  const store = createLedgerStore({ storage, now: () => current, random: () => forced.shift() ?? fallback() })
  await store.initialize()
  const created = await store.createLedger({ name: SAMPLE_OFFICE_NAME, filing: 'blue', year: SAMPLE_YEAR })
  if (!created.ok) throw new Error('帳簿を作れなかった')
  const { folder } = created

  const yearText = serializeYearFile((options.editYear ?? ((year) => year))(createSampleYear()))
  if (!yearText.ok) throw new Error(`その年の帳簿のファイルを書き出せない: ${JSON.stringify(yearText.issues)}`)
  await storage.saveText(folder, 'office.json', serializeOfficeFile((options.editOffice ?? ((office) => office))(createSampleOffice())), SAMPLE_DEVICE_ID)
  await storage.saveText(folder, `${SAMPLE_YEAR}.json`, yearText.value, SAMPLE_DEVICE_ID)
  const opened = await store.openLedger(folder)
  if (!opened.ok) throw new Error(`見本の帳簿を開けなかった: ${JSON.stringify(opened)}`)

  return {
    storage,
    store,
    folder,
    setNow: (iso: string) => {
      current = new Date(iso)
    },
    // 次に作る ID の、頭文字の後ろの12文字を決める
    forceNextId: (suffix: string) => {
      forced = randomsForId(suffix)
    },
  }
}

export async function readYear(storage: LedgerStorage, folder: string): Promise<YearFile> {
  const result = parseYearFile(await storage.readText(folder, `${SAMPLE_YEAR}.json`))
  if (!result.ok) throw new Error(`その年の帳簿のファイルが検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

export async function readOffice(storage: LedgerStorage, folder: string): Promise<OfficeFile> {
  const result = parseOfficeFile(await storage.readText(folder, 'office.json'))
  if (!result.ok) throw new Error(`事業所のファイルが検査に通らない: ${JSON.stringify(result.issues)}`)
  return result.value
}

export function closeSampleYear(year: YearFile): YearFile {
  return { ...year, status: 'closed', closedAt: '2024-12-11T09:30:00+09:00' }
}
