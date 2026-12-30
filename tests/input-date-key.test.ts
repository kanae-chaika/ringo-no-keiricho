import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { applyDateKey } from '@core/input'

// 要件定義.md 4章「キーの動き」。T で今日の日付、+ で1日後、- で1日前。
// ±1日の基準: 欄に日付があればその日付、欄が空なら前の行の日付、どちらも無ければ今日。
// 年度（1月1日〜12月31日）の外へは動かさない。今日が年度の外なら、T も、基準が今日の + と - も何も入れない。
// 日付はすべて架空のもの。

type Context = Parameters<typeof applyDateKey>[1]

// 年度は2026年、今日は年度の中、欄は空、前の行は無い。各テストは確かめたい値だけを上書きする。
function context(overrides: Partial<Context>): Context {
  return {
    year: 2026,
    today: '2026-08-15',
    fieldInput: '',
    previousRowDate: null,
    ...overrides,
  }
}

const NO_DATE = { hasDate: false }

function dated(date: string) {
  return { hasDate: true, date }
}

describe('applyDateKey', () => {
  describe('T: 今日の日付', () => {
    it('今日が年度の中なら今日の日付になる', () => {
      expect(applyDateKey('T', context({ today: '2026-03-10' }))).toEqual(dated('2026-03-10'))
    })

    it.each(['2026-01-01', '2026-12-31'])('今日が年度の端（%s）でも今日の日付になる', (today) => {
      expect(applyDateKey('T', context({ today }))).toEqual(dated(today))
    })

    it('欄に日付が入っていても今日の日付になる', () => {
      expect(applyDateKey('T', context({ today: '2026-03-10', fieldInput: '5/1' }))).toEqual(dated('2026-03-10'))
    })

    it('前の行に日付があっても今日の日付になる', () => {
      expect(applyDateKey('T', context({ today: '2026-03-10', previousRowDate: '2026-05-01' }))).toEqual(
        dated('2026-03-10'),
      )
    })

    it('年度が2026年で今日が2027年1月5日のとき、日付を入れない（例外を投げない）', () => {
      const ctx = context({ year: 2026, today: '2027-01-05' })
      expect(() => applyDateKey('T', ctx)).not.toThrow()
      expect(applyDateKey('T', ctx)).toEqual(NO_DATE)
    })

    it('今日が年度より前（2025-12-31）のときも日付を入れない', () => {
      expect(applyDateKey('T', context({ year: 2026, today: '2025-12-31' }))).toEqual(NO_DATE)
    })
  })

  describe('+ / -: 基準の日付から1日動く', () => {
    describe('欄に日付が入っていれば、その日付が基準', () => {
      it.each([
        ['+', '2026-03-11'],
        ['-', '2026-03-09'],
      ] as const)('欄が 3/10 で %s は %s になる', (key, expected) => {
        expect(applyDateKey(key, context({ fieldInput: '3/10' }))).toEqual(dated(expected))
      })

      it('欄が 101 の形（310）でも基準になる', () => {
        expect(applyDateKey('+', context({ fieldInput: '310' }))).toEqual(dated('2026-03-11'))
      })

      it('欄が全角の「１２０」でも基準になる', () => {
        expect(applyDateKey('+', context({ fieldInput: '１２０' }))).toEqual(dated('2026-01-21'))
      })

      it('欄に日付があれば、前の行の日付と今日より欄の日付を使う', () => {
        const ctx = context({ today: '2026-08-15', previousRowDate: '2026-05-01', fieldInput: '3/10' })
        expect(applyDateKey('+', ctx)).toEqual(dated('2026-03-11'))
        expect(applyDateKey('-', ctx)).toEqual(dated('2026-03-09'))
      })

      it('欄の年は年度の年として読む（今日の年ではない）', () => {
        const ctx = context({ year: 2026, today: '2027-01-05', fieldInput: '3/10' })
        expect(applyDateKey('+', ctx)).toEqual(dated('2026-03-11'))
      })
    })

    describe('欄が空なら、前の行の日付が基準', () => {
      it.each([
        ['+', '2026-05-02'],
        ['-', '2026-04-30'],
      ] as const)('前の行が 2026-05-01 で %s は %s になる', (key, expected) => {
        const ctx = context({ today: '2026-08-15', previousRowDate: '2026-05-01' })
        expect(applyDateKey(key, ctx)).toEqual(dated(expected))
      })

      it('欄が空白だけのときも空と同じに扱い、前の行の日付を基準にする', () => {
        const ctx = context({ today: '2026-08-15', previousRowDate: '2026-05-01', fieldInput: ' 　' })
        expect(applyDateKey('+', ctx)).toEqual(dated('2026-05-02'))
      })

      it('前の行があれば、今日が年度の外でも前の行の日付を基準にする', () => {
        const ctx = context({ year: 2026, today: '2027-01-05', previousRowDate: '2026-05-01' })
        expect(applyDateKey('+', ctx)).toEqual(dated('2026-05-02'))
        expect(applyDateKey('-', ctx)).toEqual(dated('2026-04-30'))
      })
    })

    describe('欄が空で前の行も無ければ、今日が基準', () => {
      it.each([
        ['+', '2026-08-16'],
        ['-', '2026-08-14'],
      ] as const)('今日が 2026-08-15 で %s は %s になる', (key, expected) => {
        expect(applyDateKey(key, context({ today: '2026-08-15' }))).toEqual(dated(expected))
      })

      it.each(['+', '-'] as const)('今日が年度の外（2027-01-05）なら %s は日付を入れない', (key) => {
        const ctx = context({ year: 2026, today: '2027-01-05' })
        expect(() => applyDateKey(key, ctx)).not.toThrow()
        expect(applyDateKey(key, ctx)).toEqual(NO_DATE)
      })

      // 1日動かすと年度の中に入る今日でも、今日が年度の外なので何も入れない。
      it('今日が年度の前日（2025-12-31）でも、+ で2026-01-01 にはせず日付を入れない', () => {
        expect(applyDateKey('+', context({ year: 2026, today: '2025-12-31' }))).toEqual(NO_DATE)
      })

      it('今日が年度の翌日（2027-01-01）でも、- で2026-12-31 にはせず日付を入れない', () => {
        expect(applyDateKey('-', context({ year: 2026, today: '2027-01-01' }))).toEqual(NO_DATE)
      })
    })
  })

  // 文書に無い細かい点。計画の既定（何も入れない）に従う。使う人への確認が済むまでの決め。
  describe('基準にできない値', () => {
    it.each(['abc', '2/30', '13/1'])('欄が解釈できない「%s」なら、前の行へ進まず日付を入れない', (fieldInput) => {
      const ctx = context({ fieldInput, previousRowDate: '2026-05-01' })
      expect(applyDateKey('+', ctx)).toEqual(NO_DATE)
      expect(applyDateKey('-', ctx)).toEqual(NO_DATE)
    })

    it.each(['2025-12-31', '2027-01-01', '2026/05/01', '2026-02-30'])(
      '前の行の日付が年度の外か壊れた形（%s）なら、日付を入れない',
      (previousRowDate) => {
        const ctx = context({ previousRowDate })
        expect(applyDateKey('+', ctx)).toEqual(NO_DATE)
        expect(applyDateKey('-', ctx)).toEqual(NO_DATE)
      },
    )
  })

  describe('年度の外へは動かさない', () => {
    it('欄が 12/31 で + は 12/31 のまま', () => {
      expect(applyDateKey('+', context({ fieldInput: '12/31' }))).toEqual(dated('2026-12-31'))
    })

    it('欄が 1/1 で - は 1/1 のまま', () => {
      expect(applyDateKey('-', context({ fieldInput: '1/1' }))).toEqual(dated('2026-01-01'))
    })

    it('前の行が 12/31 で + は 12/31 のまま', () => {
      expect(applyDateKey('+', context({ previousRowDate: '2026-12-31' }))).toEqual(dated('2026-12-31'))
    })

    it('前の行が 1/1 で - は 1/1 のまま', () => {
      expect(applyDateKey('-', context({ previousRowDate: '2026-01-01' }))).toEqual(dated('2026-01-01'))
    })

    it('今日が 12/31 で、欄が空で前の行も無いとき、+ は 12/31 のまま', () => {
      expect(applyDateKey('+', context({ today: '2026-12-31' }))).toEqual(dated('2026-12-31'))
    })

    it('今日が 1/1 で、欄が空で前の行も無いとき、- は 1/1 のまま', () => {
      expect(applyDateKey('-', context({ today: '2026-01-01' }))).toEqual(dated('2026-01-01'))
    })
  })

  describe('月の変わり目とうるう年', () => {
    it.each([
      [2026, '2026-01-31', '2026-02-01'],
      [2028, '2028-02-28', '2028-02-29'],
      [2028, '2028-02-29', '2028-03-01'],
      [2026, '2026-02-28', '2026-03-01'],
      [2026, '2026-04-30', '2026-05-01'],
      [2100, '2100-02-28', '2100-03-01'],
      [2000, '2000-02-28', '2000-02-29'],
    ])('年度%iで %s の + は %s になる', (year, base, expected) => {
      expect(applyDateKey('+', context({ year, today: `${year}-06-01`, previousRowDate: base }))).toEqual(
        dated(expected),
      )
    })

    it.each([
      [2026, '2026-02-01', '2026-01-31'],
      [2028, '2028-03-01', '2028-02-29'],
      [2026, '2026-03-01', '2026-02-28'],
      [2026, '2026-05-01', '2026-04-30'],
    ])('年度%iで %s の - は %s になる', (year, base, expected) => {
      expect(applyDateKey('-', context({ year, today: `${year}-06-01`, previousRowDate: base }))).toEqual(
        dated(expected),
      )
    })
  })

  describe('時計を読まず、タイムゾーンで日がずれない', () => {
    const originalTimeZone = process.env.TZ

    afterEach(() => {
      vi.useRealTimers()
      if (originalTimeZone === undefined) delete process.env.TZ
      else process.env.TZ = originalTimeZone
    })

    it('システムの時刻を別の日にしても、結果は引数の今日だけで決まる', () => {
      vi.useFakeTimers()
      vi.setSystemTime(Date.UTC(2030, 6, 1, 12, 0, 0))

      expect(applyDateKey('T', context({ today: '2026-03-10' }))).toEqual(dated('2026-03-10'))
      expect(applyDateKey('+', context({ today: '2026-03-10' }))).toEqual(dated('2026-03-11'))
      expect(applyDateKey('-', context({ today: '2026-03-10' }))).toEqual(dated('2026-03-09'))
    })

    it('システムの時刻が年度の中でも、引数の今日が年度の外なら T は日付を入れない', () => {
      vi.useFakeTimers()
      vi.setSystemTime(Date.UTC(2026, 5, 1, 12, 0, 0))

      expect(applyDateKey('T', context({ year: 2026, today: '2027-01-05' }))).toEqual(NO_DATE)
    })

    // UTC から大きく離れた東と西のタイムゾーンで、日付の境目をまたぐ計算が同じ結果になる。
    it.each(['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Asia/Tokyo', 'UTC'])(
      'タイムゾーンが %s でも同じ日付になる',
      (timeZone) => {
        process.env.TZ = timeZone

        expect(applyDateKey('+', context({ previousRowDate: '2026-01-31' }))).toEqual(dated('2026-02-01'))
        expect(applyDateKey('-', context({ previousRowDate: '2026-03-01' }))).toEqual(dated('2026-02-28'))
        expect(applyDateKey('+', context({ fieldInput: '12/31' }))).toEqual(dated('2026-12-31'))
        expect(applyDateKey('-', context({ fieldInput: '1/1' }))).toEqual(dated('2026-01-01'))
        expect(applyDateKey('T', context({ today: '2026-01-01' }))).toEqual(dated('2026-01-01'))
      },
    )

    it('core/input のコードは、引数なしの new Date() と Date.now() で時計を読まない', () => {
      const inputDir = fileURLToPath(new URL('../core/input', import.meta.url))
      const files = readdirSync(inputDir).filter((name) => name.endsWith('.ts'))
      // たどり方を誤って0件のまま通るのを防ぐ。
      expect(files).toContain('date.ts')

      const clockReads = files.flatMap((name) => {
        const source = readFileSync(join(inputDir, name), 'utf8')
        return /\bDate\.now\s*\(|\bnew\s+Date\s*\(\s*\)|\bnew\s+Date\b(?!\s*\()/.test(source) ? [name] : []
      })
      expect(clockReads).toEqual([])
    })
  })
})

describe('要件定義.md の日付のキーの決まり', () => {
  // 使う人が決めた文なので、一字一句そのまま、日付の行のすぐ下に4行で入っていることを確かめる。
  it('4章「キーの動き」の日付の行のすぐ下に、キーの決まりの4行がある', () => {
    const lines = readFileSync(new URL('../docs/requirements/要件定義.md', import.meta.url), 'utf8').split('\n')
    const dateLineIndex = lines.indexOf('- 日付は 1/1 か 101 の形で入れる。キー1つで今日の日付、±1日を入れられる。')
    expect(dateLineIndex).toBeGreaterThan(-1)

    expect(lines.slice(dateLineIndex + 1, dateLineIndex + 5)).toEqual([
      '  - キー: T で今日の日付、+ で1日後、- で1日前。',
      '  - ±1日の基準: 欄が空なら前の行の日付、日付が入っていればその日付。欄が空で前の行も無いときは、今日の日付。',
      '  - 年度の外へは動かさない（12月31日で + を押しても12月31日のまま、1月1日で - を押しても1月1日のまま）。今日が年度の外にあるときは、T を押しても何も入れない。欄が空で前の行も無いときの + と - も同じ。',
      '  - 欄に日付として読めない値が入っているときは、+ と - を押しても何も入れない（入っている値を消さない）。',
    ])
    // 4行の次は、もとの「出納帳の金額」の行が続く（間に別の行を足していない）。
    expect(lines[dateLineIndex + 5]).toBe(
      '- 出納帳の金額は、収入か支出の片方にだけ止まる。相手科目が借方の勘定科目なら支出、貸方の勘定科目なら収入。',
    )
  })
})
