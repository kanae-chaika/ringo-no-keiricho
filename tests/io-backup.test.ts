import { describe, expect, it } from 'vitest'
import {
  BACKUP_MEMO_MAX_LENGTH,
  backupFolderPath,
  classifyBackup,
  compareListedBackups,
  createOfficeFile,
  createYearFile,
  parseBackupFileName,
  parseYearFile,
  planBackupFile,
  restoredOfficeFile,
  restoredYearFile,
  sameSlotBackupNames,
  selectBackupsToPrune,
  serializeOfficeFile,
  serializeYearFile,
  withBackupMemo,
} from '@core/io'
import type { BackupIdentity, BackupInfo, BackupSource, ClassifiedBackup, JsonObject, ListedBackup } from '@core/io'
import type { OfficeFile, YearFile } from '@core/model'
import { expectOk } from './fixtures/issues'
import { V1_OFFICE_ID, V1_YEAR, createVersion1Year, toFileText } from './fixtures/version1Book'

// バックアップのファイルの名前・中身・検査・自動で消す分の選び方・戻す内容（保存形式.md 6章、Issue 旧#54）。帳簿は架空のもの。

const NOW = '2026-12-08T14:02:00+09:00'
const DEVICE_ID = 'd_aaaaaaaaaaaa'
const YEAR = 2026

function newOffice(): OfficeFile {
  return createOfficeFile({ year: YEAR, name: '架空の事業所', deviceId: DEVICE_ID, now: NOW, random: () => 0.5 })
}

function newYear(office: OfficeFile = newOffice()): YearFile {
  return createYearFile({ office, year: YEAR, filing: 'blue', deviceId: DEVICE_ID, now: NOW })
}

function jsonOf(text: string): JsonObject {
  return JSON.parse(text) as JsonObject
}

function yearJson(year: YearFile = newYear()): JsonObject {
  return jsonOf(expectOk(serializeYearFile(year)))
}

function info(change: Partial<BackupInfo> = {}): BackupInfo {
  return { kind: 'auto', reason: null, memo: null, keep: false, takenAt: NOW, voucherCount: 0, ...change }
}

function source(change: Partial<BackupSource> = {}): BackupSource {
  return { fileName: '2026.json', savedAt: NOW, original: yearJson(), backup: info(), ...change }
}

// これから書くバックアップの中身（番号を付けずに書くもの）
function textOf(target: BackupSource): string {
  const planned = planBackupFile(target, [])
  if (planned === null) throw new Error('書くものが無い')
  return planned.text
}

describe('バックアップのファイルの名前を読む', () => {
  it('番号の無い名前は、日時と種類を読む', () => {
    expect(parseBackupFileName('2026-12-08T140200-auto.json')).toEqual({ stamp: '2026-12-08T140200', localTime: '2026-12-08T14:02:00', kind: 'auto', no: null })
    expect(parseBackupFileName('2026-12-08T140200-manual.json')).toMatchObject({ kind: 'manual', no: null })
  })

  it('番号付きの名前は、番号を読む（2から。桁の多い番号も丸めない）', () => {
    expect(parseBackupFileName('2026-12-08T140200-auto-2.json')).toMatchObject({ stamp: '2026-12-08T140200', kind: 'auto', no: 2n })
    expect(parseBackupFileName('2026-12-08T140200-auto-10.json')).toMatchObject({ no: 10n })
    expect(parseBackupFileName('2026-12-08T140200-auto-99999999999999999999.json')).toMatchObject({ no: 99999999999999999999n })
  })

  it.each([
    '2026-12-08T140200-auto 2.json',
    '2026-12-08T140200-auto-1.json',
    '2026-12-08T140200-auto-0.json',
    '2026-12-08T140200-auto-02.json',
    '2026-12-08T140200-auto.json.tmp-d_x',
    '2026-12-08T140200-other.json',
    '2026-12-08T14:02:00-auto.json',
    '2026-12-08T140200-auto',
    '2026.json',
  ])('%s は、バックアップの名前として読まない', (name) => {
    expect(parseBackupFileName(name)).toBeNull()
  })
})

describe('バックアップを置くフォルダ', () => {
  it('元のファイルの名前から .json を除いた名前のフォルダ', () => {
    expect(backupFolderPath('2026.json')).toBe('backups/2026')
    expect(backupFolderPath('2025-r1.json')).toBe('backups/2025-r1')
    expect(backupFolderPath('office.json')).toBe('backups/office')
  })
})

describe('これから書くバックアップ', () => {
  it('同じ日時・種類のファイルが無ければ、番号の無い名前で、元の内容に backup を足したものを書く', () => {
    const target = source()

    const planned = planBackupFile(target, [])

    expect(planned?.path).toBe('backups/2026/2026-12-08T140200-auto.json')
    const { backup, ...original } = jsonOf(planned?.text ?? '')
    expect(backup).toEqual(target.backup)
    expect(original).toEqual(target.original)
  })

  it('自分で保存した分は、名前の種類が manual', () => {
    expect(planBackupFile(source({ fileName: 'office.json', backup: info({ kind: 'manual', keep: true }) }), [])?.path).toBe('backups/office/2026-12-08T140200-manual.json')
  })

  it('元の内容と kind・reason・keep が同じものが既にあれば、書かない（takenAt と memo の違いは見ない）', () => {
    const existing = textOf(source({ backup: info({ takenAt: '2026-12-01T09:00:00+09:00', memo: '前のメモ' }) }))

    expect(planBackupFile(source(), [{ name: '2026-12-08T140200-auto.json', text: existing }])).toBeNull()
    expect(planBackupFile(source(), [{ name: '2026-12-08T140200-auto-3.json', text: existing }])).toBeNull()
  })

  it.each([
    ['元の内容が違う', source({ original: { ...yearJson(), revision: 9001 } })],
    ['keep が違う', source({ backup: info({ keep: true }) })],
    ['reason が違う', source({ backup: info({ reason: 'close' }) })],
  ])('%s ときは、既にあるファイルを上書きせず、2の番号を付ける', (_title, existing) => {
    const planned = planBackupFile(source(), [{ name: '2026-12-08T140200-auto.json', text: textOf(existing) }])

    expect(planned?.path).toBe('backups/2026/2026-12-08T140200-auto-2.json')
  })

  it('JSON として読めないファイル・backup の無いファイルは、違うものとして番号を付ける', () => {
    for (const text of ['{ "壊れた": ', '[]', '{ "架空の内容": "前に取ったバックアップ" }\n']) {
      expect(planBackupFile(source(), [{ name: '2026-12-08T140200-auto.json', text }])?.path, text).toBe('backups/2026/2026-12-08T140200-auto-2.json')
    }
  })

  it('番号は、空いているいちばん小さいもの（2から）を使う', () => {
    const other = textOf(source({ original: { ...yearJson(), revision: 9001 } }))
    const existing = (names: string[]) => names.map((name) => ({ name, text: other }))

    expect(planBackupFile(source(), existing(['2026-12-08T140200-auto.json', '2026-12-08T140200-auto-3.json']))?.path).toBe('backups/2026/2026-12-08T140200-auto-2.json')
    expect(planBackupFile(source(), existing(['2026-12-08T140200-auto.json', '2026-12-08T140200-auto-2.json', '2026-12-08T140200-auto-3.json']))?.path).toBe(
      'backups/2026/2026-12-08T140200-auto-4.json',
    )
    expect(planBackupFile(source(), existing(['2026-12-08T140200-auto.json', '2026-12-08T140200-auto-99999999999999999999.json']))?.path).toBe('backups/2026/2026-12-08T140200-auto-2.json')
    // 番号の無い名前が空いていれば、それを使う
    expect(planBackupFile(source(), existing(['2026-12-08T140200-auto-2.json']))?.path).toBe('backups/2026/2026-12-08T140200-auto.json')
  })

  it('比べる相手は、同じ日時・同じ種類の、決まった名前の形のファイルだけ', () => {
    const names = [
      '2026-12-08T140200-auto.json',
      '2026-12-08T140200-auto-2.json',
      '2026-12-08T140200-auto 2.json',
      '2026-12-08T140200-auto-1.json',
      '2026-12-08T140200-auto.json.tmp-d_x',
      '2026-12-08T140200-manual.json',
      '2026-12-08T140201-auto.json',
    ]

    expect(sameSlotBackupNames(names, source())).toEqual(['2026-12-08T140200-auto.json', '2026-12-08T140200-auto-2.json'])
  })
})

describe('バックアップの中身を調べる', () => {
  const office = newOffice()
  const year = newYear(office)
  const yearIdentity: BackupIdentity = { target: 'year', officeId: office.id, year: YEAR }
  const officeIdentity: BackupIdentity = { target: 'office', officeId: office.id }

  function yearBackup(change: (original: JsonObject) => JsonObject = (original) => original, backup: unknown = info()): string {
    return `${JSON.stringify({ ...change(yearJson(year)), backup }, null, 2)}\n`
  }

  it('同じ事業所・同じ年のその年の帳簿のファイルは使える。内容から backup は除いてある', () => {
    const result = classifyBackup(yearBackup(), yearIdentity)

    expect(result).toEqual({ type: 'usable', backup: info(), content: { target: 'year', file: year } })
  })

  it('同じ事業所の office.json は使える', () => {
    const backup = info({ kind: 'manual', keep: true, voucherCount: null })
    const text = `${JSON.stringify({ ...jsonOf(serializeOfficeFile(office)), backup }, null, 2)}\n`

    expect(classifyBackup(text, officeIdentity)).toEqual({ type: 'usable', backup, content: { target: 'office', file: office } })
  })

  it('古い版のその年の帳簿のファイルのバックアップは、今の版に変換した内容で使える', () => {
    // 古い版の帳簿を開くときに書く、変換の直前の節目（migrate）と同じ形
    const backup = info({ reason: 'migrate', keep: true, voucherCount: 2 })
    const text = toFileText({ ...createVersion1Year(), backup })
    const converted = expectOk(parseYearFile(toFileText(createVersion1Year())))

    const result = classifyBackup(text, { target: 'year', officeId: V1_OFFICE_ID, year: V1_YEAR })

    expect(result).toEqual({ type: 'usable', backup, content: { target: 'year', file: converted } })
    expect(classifyBackup(text, { target: 'year', officeId: V1_OFFICE_ID, year: V1_YEAR + 1 }).type).toBe('foreign')
  })

  it('別の事業所・別の年のファイルは、読めても使えない', () => {
    expect(classifyBackup(yearBackup((original) => ({ ...original, officeId: `${office.id.slice(0, -1)}${office.id.endsWith('z') ? 'y' : 'z'}` })), yearIdentity).type).toBe('foreign')
    expect(classifyBackup(yearBackup((original) => ({ ...original, year: YEAR - 1 })), yearIdentity).type).toBe('foreign')
    expect(classifyBackup(yearBackup(), { target: 'year', officeId: office.id, year: YEAR + 1 }).type).toBe('foreign')
  })

  it.each<[string, () => string, BackupIdentity]>([
    ['JSON でない', () => '{ "壊れた": ', yearIdentity],
    ['読み込みの検査を通らない', () => yearBackup((original) => ({ ...original, lastVoucherNo: -1 })), yearIdentity],
    ['種類が違う（その年の帳簿のファイルを office.json として読む）', () => yearBackup(), officeIdentity],
    ['backup が無い', () => expectOk(serializeYearFile(year)), yearIdentity],
    ['backup の kind が決まった値でない', () => yearBackup(undefined, { ...info(), kind: 'daily' }), yearIdentity],
    ['backup の keep が真偽でない', () => yearBackup(undefined, { ...info(), keep: 'yes' }), yearIdentity],
    ['backup の takenAt が日時でない', () => yearBackup(undefined, { ...info(), takenAt: '昨日' }), yearIdentity],
  ])('%s ファイルは読めない', (_title, text, identity) => {
    expect(classifyBackup(text(), identity)).toEqual({ type: 'unreadable' })
  })
})

describe('自動で消す分を選ぶ', () => {
  const TODAY = '2026-12-12'
  const office = newOffice()

  function usable(savedAt: string, backup: Partial<BackupInfo> = {}): ClassifiedBackup {
    return { type: 'usable', backup: info(backup), content: { target: 'year', file: { ...newYear(office), savedAt } } }
  }

  // 名前の日時と、内容を保存した日時が同じ、自動の分
  function auto(date: string, time = '10:00:00', content?: ClassifiedBackup, kind: 'auto' | 'manual' = 'auto'): ListedBackup {
    const name = `${date}T${time.replaceAll(':', '')}-${kind}.json`
    const parts = parseBackupFileName(name)
    if (parts === null) throw new Error(`バックアップの名前でない: ${name}`)
    return { name, parts, content: content ?? usable(`${date}T${time}+09:00`) }
  }

  function namesOf(listed: ListedBackup[]): string[] {
    return listed.map((item) => item.name)
  }

  function version(date: string, time: string, revision: number): ListedBackup {
    const file = { ...newYear(office), savedAt: `${date}T10:00:00+09:00`, revision }
    return auto(date, time, { type: 'usable', backup: info(), content: { target: 'year', file } })
  }

  it('同じ秒に保存した分は、書いた版より新しい版を残す', () => {
    const written = version(TODAY, '11:00:00', 11)
    const older = version(TODAY, '12:00:00', 10)
    const newer = version(TODAY, '10:00:00', 12)

    expect(selectBackupsToPrune([newer, written, older], TODAY, written.name)).toEqual([older.name])
  })

  it('30日より前の月末の同秒の分は、一覧の順によらず新しい版を残す', () => {
    const written = auto(TODAY)
    const older = version('2026-09-30', '12:00:00', 10)
    const newer = version('2026-09-30', '10:00:00', 11)

    for (const order of [[older, newer], [newer, older]]) {
      expect(selectBackupsToPrune([written, ...order], TODAY, written.name)).toEqual([older.name])
    }
  })

  it('今日から30日前の日以降の分は消さず、それより前は月ごとにいちばん新しい1つを残す', () => {
    const written = auto(TODAY)
    const kept = [auto('2026-11-12'), auto('2026-11-30'), auto('2026-11-11'), auto('2026-10-20', '18:00:00'), auto('2026-09-15'), auto('2025-12-31')]
    const removed = [auto('2026-11-05'), auto('2026-10-20', '09:00:00'), auto('2026-10-03'), auto('2026-09-05')]

    const selected = selectBackupsToPrune([written, ...kept, ...removed], TODAY, written.name)

    expect(selected.sort()).toEqual(namesOf(removed).sort())
  })

  it('書いた分と同じ日の前の分は消し、書いた分は消さない', () => {
    const written = auto(TODAY, '15:00:00')
    const sameDay = [auto(TODAY, '09:30:00'), auto(TODAY, '11:00:00')]

    expect(selectBackupsToPrune([written, ...sameDay, auto('2026-12-11')], TODAY, written.name).sort()).toEqual(namesOf(sameDay).sort())
  })

  it('書いた分と同じ日でも、書いた分より後に保存した内容の分は消さない（その年の帳簿のファイルが古い内容に入れ替わったとき）', () => {
    const written = auto(TODAY, '10:00:00')
    const before = auto(TODAY, '09:00:00')
    const after = auto(TODAY, '12:00:00')

    expect(selectBackupsToPrune([written, before, after], TODAY, written.name)).toEqual([before.name])
  })

  it('30日より前の日付の内容を書いたときも、書いた分は消さない', () => {
    const written = auto('2026-10-03')
    const later = auto('2026-10-20')

    expect(selectBackupsToPrune([written, later], TODAY, written.name)).toEqual([])
  })

  it('節目の分・自分で保存した分・読めないファイル・別の帳簿のファイル・今日より後の日付の分は消さず、月の最後の1つにも数えない', () => {
    const written = auto(TODAY)
    const latestAuto = auto('2026-10-20')
    const notCandidates = [
      auto('2026-10-25', '10:00:00', usable('2026-10-25T10:00:00+09:00', { reason: 'close', keep: true })),
      auto('2026-10-26', '10:00:00', usable('2026-10-26T10:00:00+09:00', { kind: 'manual', keep: true }), 'manual'),
      // 名前は auto だが、中身の kind が manual
      auto('2026-10-27', '10:00:00', usable('2026-10-27T10:00:00+09:00', { kind: 'manual' })),
      // 名前は manual だが、中身の kind が auto
      auto('2026-10-24', '10:00:00', usable('2026-10-24T10:00:00+09:00'), 'manual'),
      auto('2026-10-28', '10:00:00', { type: 'unreadable' }),
      auto('2026-10-29', '10:00:00', { type: 'foreign', backup: info() }),
      auto('2027-01-05'),
      // 同じ日の、節目の分
      auto(TODAY, '09:00:00', usable(`${TODAY}T09:00:00+09:00`, { reason: 'reopen', keep: true })),
    ]
    const removed = auto('2026-10-03')

    expect(selectBackupsToPrune([written, latestAuto, ...notCandidates, removed], TODAY, written.name)).toEqual([removed.name])
  })

  it('日付は、名前ではなく、内容を保存した日時で見る', () => {
    const written = auto(TODAY)
    // 名前は30日より前だが、内容は今日から30日前の日以降
    const renamed = auto('2026-10-03', '10:00:00', usable('2026-11-20T10:00:00+09:00'))

    expect(selectBackupsToPrune([written, auto('2026-10-20'), renamed], TODAY, written.name)).toEqual([])
  })
})

describe('一覧の並び', () => {
  function listed(name: string, takenAt: string | null): ListedBackup {
    const parts = parseBackupFileName(name)
    if (parts === null) throw new Error(`バックアップの名前でない: ${name}`)
    return { name, parts, content: takenAt === null ? { type: 'unreadable' } : { type: 'foreign', backup: info({ takenAt }) } }
  }

  it('保存した日時の新しい順。同じ日時は、写した日時の新しい順で、読めないものを後ろにする', () => {
    const items = [
      listed('2026-12-07T090000-auto.json', '2026-12-07T09:00:00+09:00'),
      listed('2026-12-08T140200-auto-3.json', null),
      listed('2026-12-08T140200-auto-2.json', '2026-12-08T14:02:05+09:00'),
      listed('2026-12-08T140200-auto.json', '2026-12-08T14:02:09+09:00'),
      listed('2026-12-08T140200-manual.json', '2026-12-08T14:02:07+09:00'),
      listed('2026-12-09T080000-manual.json', '2026-12-09T08:00:00+09:00'),
    ]

    expect([...items].sort(compareListedBackups).map((item) => item.name)).toEqual([
      '2026-12-09T080000-manual.json',
      '2026-12-08T140200-auto.json',
      '2026-12-08T140200-manual.json',
      '2026-12-08T140200-auto-2.json',
      '2026-12-08T140200-auto-3.json',
      '2026-12-07T090000-auto.json',
    ])
  })
})

describe('メモの差し替え', () => {
  it('memo だけを変え、ほかの項目は読んだ JSON のまま残す', () => {
    const text = `${JSON.stringify({ 知らない項目: 1, ...yearJson(), version: 1, backup: { ...info({ kind: 'manual', keep: true }), 知らない項目: 2 } }, null, 2)}\n`

    const changed = withBackupMemo(text, '申告前')

    const before = jsonOf(text)
    expect(jsonOf(changed ?? '')).toEqual({ ...before, backup: { ...(before.backup as JsonObject), memo: '申告前' } })
    expect(Object.keys(jsonOf(changed ?? ''))).toEqual(Object.keys(before))
  })

  it('空のメモは null にする', () => {
    const text = textOf(source({ backup: info({ kind: 'manual', keep: true, memo: '前のメモ' }) }))

    expect((jsonOf(withBackupMemo(text, '') ?? '').backup as JsonObject).memo).toBeNull()
  })

  it('JSON でないファイル・backup の無いファイルは、書き換える中身を作らない', () => {
    expect(withBackupMemo('{ "壊れた": ', 'メモ')).toBeNull()
    expect(withBackupMemo(expectOk(serializeYearFile(newYear())), 'メモ')).toBeNull()
  })

  it('上限より長いメモは断る', () => {
    const text = textOf(source())

    expect(withBackupMemo(text, 'あ'.repeat(BACKUP_MEMO_MAX_LENGTH))).not.toBeNull()
    expect(() => withBackupMemo(text, 'あ'.repeat(BACKUP_MEMO_MAX_LENGTH + 1))).toThrow()
  })
})

describe('戻す内容', () => {
  it('その年の帳簿のファイルは、未確定にし、revision・savedAt・savedBy・revisionOf は今の値を残す', () => {
    const backup: YearFile = { ...newYear(), status: 'closed', closedAt: '2026-11-30T10:00:00+09:00', revision: 3, savedAt: '2026-11-30T10:00:00+09:00', savedBy: 'd_bbbbbbbbbbbb', revisionOf: null }
    const current: YearFile = { ...newYear(), revision: 12, savedAt: '2026-12-08T14:02:00+09:00', savedBy: DEVICE_ID, revisionOf: '2026.json' }

    expect(restoredYearFile(backup, current)).toEqual({ ...backup, status: 'open', closedAt: null, revision: 12, savedAt: current.savedAt, savedBy: DEVICE_ID, revisionOf: '2026.json' })
  })

  it('office.json は、年度の一覧・revision・savedAt・savedBy だけ今の値を残す', () => {
    const backup: OfficeFile = { ...newOffice(), name: '前の名前', revision: 3, savedAt: '2026-11-30T10:00:00+09:00', savedBy: 'd_bbbbbbbbbbbb' }
    const current = { ...newOffice(), revision: 12, years: [{ year: 2026, folder: '.' }, { year: 2027, folder: '../翌年.keiricho' }] }

    expect(restoredOfficeFile(backup, current)).toEqual({ ...backup, years: current.years, revision: 12, savedAt: current.savedAt, savedBy: current.savedBy })
  })
})
