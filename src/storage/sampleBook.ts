// ブラウザ用の保存先に初めから入れておく見本の帳簿（架空の事業所・架空の取引）。
// core/io の createOfficeFile・createYearFile で作り、出納帳（現金）の伝票を足す。
// はじめの画面の一覧に出すため、アプリの設定の最近開いた帳簿の一覧にも入れる。
import { DEFAULT_ZOOM_PERCENT } from '@core/input'
import { createOfficeFile, createYearFile, serializeOfficeFile, serializeYearFile } from '@core/io'
import type { Voucher, YearFile } from '@core/model'
import { serializeSettings } from '../stores/appSettings'
import type { LedgerStorage } from './types'

const SAMPLE_DEVICE_ID = 'd_m1h0n0ch0b0o'
const SAMPLE_OFFICE_NAME = '見本の青果店'
const SAMPLE_YEAR = 2026
const SAMPLE_SAVED_AT = '2026-04-30T18:00:00+09:00'

// 科目の ID と名前（createInitialAccounts の並び順で決まる）
const CASH = { accountId: 'k_001', accountName: '現金' }
const SALES = { accountId: 'k_062', accountName: '売上高' }
const SUPPLIES = { accountId: 'k_087', accountName: '消耗品費' }

type Entry = { accountId: string; accountName: string }

// 出納帳の伝票（行1つ、借方と貸方の両方あり）
function cashbookVoucher(id: string, no: number, date: string, debit: Entry, credit: Entry, amount: number, text: string): Voucher {
  return {
    id,
    no,
    date,
    closing: false,
    kind: 'cashbook',
    draft: false,
    origin: null,
    // 入れた日を記帳日にする（架空の値）
    enteredAt: `${date}T10:00:00+09:00`,
    businessPercent: null,
    lines: [
      {
        debit: { ...debit, subAccountId: null, subAccountName: null, amount },
        credit: { ...credit, subAccountId: null, subAccountName: null, amount },
        text,
      },
    ],
    createdAt: `${date}T10:00:00+09:00`,
    updatedAt: `${date}T10:00:00+09:00`,
  }
}

// 現金が借方なら収入、貸方なら支出
const SAMPLE_VOUCHERS: Voucher[] = [
  cashbookVoucher('v_s4mp1e0c4sh1', 1, '2026-04-01', CASH, SALES, 12800, 'りんごの売上'),
  cashbookVoucher('v_s4mp1e0c4sh2', 2, '2026-04-03', SUPPLIES, CASH, 1650, '包装紙'),
  cashbookVoucher('v_s4mp1e0c4sh3', 3, '2026-04-10', CASH, SALES, 9400, 'みかんの売上'),
  cashbookVoucher('v_s4mp1e0c4sh4', 4, '2026-04-15', SUPPLIES, CASH, 880, '値札シール'),
]

// 事業所の ID を毎回同じにするための決まった乱数
function fixedRandom(): () => number {
  let count = 0
  return () => {
    count += 1
    return (count * 0.271) % 1
  }
}

function createSampleFiles(): { officeText: string; yearText: string } {
  const office = createOfficeFile({ year: SAMPLE_YEAR, name: SAMPLE_OFFICE_NAME, deviceId: SAMPLE_DEVICE_ID, now: SAMPLE_SAVED_AT, random: fixedRandom() })
  const year: YearFile = {
    ...createYearFile({ office, year: SAMPLE_YEAR, filing: 'blue', deviceId: SAMPLE_DEVICE_ID, now: SAMPLE_SAVED_AT }),
    vouchers: SAMPLE_VOUCHERS,
    lastVoucherNo: SAMPLE_VOUCHERS.length,
  }
  const yearText = serializeYearFile(year)
  if (!yearText.ok) throw new Error(`見本の帳簿を書き出せない: ${JSON.stringify(yearText.issues)}`)
  return { officeText: serializeOfficeFile(office), yearText: yearText.value }
}

// まだ何も入っていないブラウザ用の保存先に、見本の年度のフォルダ（直下に office.json と <年>.json）と、それを最近開いた帳簿の一覧に入れた設定を書く。
// 起動しただけでは開かず、はじめの画面に出す（最後に開いた帳簿は無い）。
export async function writeSampleBook(storage: LedgerStorage): Promise<void> {
  const { officeText, yearText } = createSampleFiles()
  const folder = await storage.createYearFolder(`${SAMPLE_YEAR}_${SAMPLE_OFFICE_NAME}`)
  if (folder === null) throw new Error('見本の年度のフォルダを作れない')
  await storage.saveText(folder, 'office.json', officeText, SAMPLE_DEVICE_ID)
  await storage.saveText(folder, `${SAMPLE_YEAR}.json`, yearText, SAMPLE_DEVICE_ID)
  await storage.writeSettings(
    serializeSettings({
      deviceId: SAMPLE_DEVICE_ID,
      deviceName: null,
      recentBooks: [{ folder, officeName: SAMPLE_OFFICE_NAME, year: SAMPLE_YEAR, lastOpenedAt: SAMPLE_SAVED_AT }],
      lastBook: null,
      books: {},
      zoomPercent: DEFAULT_ZOOM_PERCENT,
    }),
  )
}
