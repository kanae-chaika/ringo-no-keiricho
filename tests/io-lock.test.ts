import { describe, expect, it } from 'vitest'
import { conflictCopyFileName, findActiveOtherLocks, findStrayJsonFiles, lockFilePath, parseLock, serializeLock } from '@core/io'
import type { BookLock } from '@core/io'

// 2台のパソコンで同じ帳簿を開いたとき（保存形式.md 7章、Issue 旧#62）の、印・食い違ったときの写しの名前・決まった名前でない JSON の見分け方。
// どれもファイルには触らない計算。端末の ID と日時は架空のもの。

const OWN_DEVICE_ID = 'd_4h8s2k9w1m3p'
const OTHER_DEVICE_ID = 'd_bbbbbbbbbbbb'
const NOW = new Date('2026-12-10T09:35:00+09:00')

function lockOf(deviceId: string, heartbeatAt: string): BookLock {
  return { deviceId, deviceName: null, openedAt: '2026-12-10T09:00:00+09:00', heartbeatAt }
}

describe('開いている間の印のファイル', () => {
  it('置き場所は、年度のフォルダの locks/<端末の ID>.json', () => {
    expect(lockFilePath(OWN_DEVICE_ID)).toBe(`locks/${OWN_DEVICE_ID}.json`)
  })

  it('中身は 7章の例の4つのキーだけで、読み直すと同じ値に戻る', () => {
    const lock: BookLock = { deviceId: OWN_DEVICE_ID, deviceName: 'MacBook Air', openedAt: '2026-12-10T09:00:00+09:00', heartbeatAt: '2026-12-10T09:30:00+09:00' }

    const text = serializeLock(lock)

    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['deviceId', 'deviceName', 'heartbeatAt', 'openedAt'])
    expect(parseLock(text)).toEqual(lock)
  })

  it('JSON でない・キーが足りない・heartbeatAt が日時でない印は、読めない印として null にする', () => {
    expect(parseLock('{')).toBeNull()
    expect(parseLock(JSON.stringify({ deviceId: OTHER_DEVICE_ID, deviceName: null, openedAt: '2026-12-10T09:00:00+09:00' }))).toBeNull()
    expect(parseLock(JSON.stringify({ ...lockOf(OTHER_DEVICE_ID, '2026-12-10T09:30:00+09:00'), heartbeatAt: 'きのう' }))).toBeNull()
  })
})

describe('開くときに知らせる、ほかの端末の印', () => {
  it('heartbeatAt がちょうど5分前の印は、開いている印として知らせる', () => {
    const lock = lockOf(OTHER_DEVICE_ID, '2026-12-10T09:30:00+09:00')

    expect(findActiveOtherLocks([lock], OWN_DEVICE_ID, NOW)).toEqual([lock])
  })

  it('heartbeatAt が5分1秒前の印は、強制終了などで残ったものとして無視する', () => {
    const lock = lockOf(OTHER_DEVICE_ID, '2026-12-10T09:29:59+09:00')

    expect(findActiveOtherLocks([lock], OWN_DEVICE_ID, NOW)).toEqual([])
  })

  it('heartbeatAt が今より後の印（時計のずれたパソコンのもの）も、開いている印として知らせる', () => {
    const lock = lockOf(OTHER_DEVICE_ID, '2026-12-10T09:40:00+09:00')

    expect(findActiveOtherLocks([lock], OWN_DEVICE_ID, NOW)).toEqual([lock])
  })

  it('自分の端末の ID の印は、新しくても、ほかのパソコンとして知らせない', () => {
    const own = lockOf(OWN_DEVICE_ID, '2026-12-10T09:34:00+09:00')
    const other = lockOf(OTHER_DEVICE_ID, '2026-12-10T09:34:00+09:00')

    expect(findActiveOtherLocks([own, other], OWN_DEVICE_ID, NOW)).toEqual([other])
  })

  it('時差の違う書き方の日時も、同じ時刻として比べる', () => {
    // 2026-12-10T00:30:00Z は 2026-12-10T09:30:00+09:00 と同じ時刻（ちょうど5分前）
    const lock = lockOf(OTHER_DEVICE_ID, '2026-12-10T00:30:00+00:00')

    expect(findActiveOtherLocks([lock], OWN_DEVICE_ID, NOW)).toEqual([lock])
  })
})

describe('食い違ったときに自分の変更を残す写しの名前', () => {
  it('修正版のその年の帳簿のファイルは、<名前から .json を除いたもの>.conflict-<端末の ID>-<日時>.json', () => {
    expect(conflictCopyFileName('2026-r1.json', OWN_DEVICE_ID, '2026-12-12T09:30:00+09:00')).toBe(`2026-r1.conflict-${OWN_DEVICE_ID}-2026-12-12T093000.json`)
  })

  it('元のその年の帳簿のファイルと office.json も、同じ形の名前にする', () => {
    expect(conflictCopyFileName('2026.json', OWN_DEVICE_ID, '2026-12-12T09:30:05+09:00')).toBe(`2026.conflict-${OWN_DEVICE_ID}-2026-12-12T093005.json`)
    expect(conflictCopyFileName('office.json', OWN_DEVICE_ID, '2026-12-12T09:30:05+09:00')).toBe(`office.conflict-${OWN_DEVICE_ID}-2026-12-12T093005.json`)
  })
})

describe('開くときに知らせる、決まった名前でない JSON', () => {
  it('クラウドが作った写し（2026 2.json）を知らせ、office.json とその年の帳簿のファイルは知らせない', () => {
    expect(findStrayJsonFiles(['2026.json', 'office.json', '2026 2.json'])).toEqual(['2026 2.json'])
  })

  it('修正版・食い違ったときの写し・一時ファイル・JSON でないファイルは知らせず、拡張子が大文字の写しは知らせる', () => {
    const names = [
      '2026.json',
      'office.json',
      '2026-r1.json',
      `2026.conflict-d_aaaaaaaaaaaa-2026-12-12T093000.json`,
      `office.conflict-d_aaaaaaaaaaaa-2026-12-12T093000.json`,
      '2026.json.tmp-d_x',
      'メモ.txt',
      'OFFICE 2.JSON',
    ]

    expect(findStrayJsonFiles(names)).toEqual(['OFFICE 2.JSON'])
  })

  it('修正版の写し（2026-r1 2.json）も、決まった名前でないものとして知らせる', () => {
    expect(findStrayJsonFiles(['2026.json', 'office.json', '2026-r1.json', '2026-r1 2.json'])).toEqual(['2026-r1 2.json'])
  })
})
