import { describe, expect, it } from 'vitest'
import {
  FREE_DEADLINE,
  INITIAL_PROCEDURE_INPUT,
  PROCEDURE_DEADLINE_CHOICES,
  applyProcedureChange,
  buildProcedureDocument,
  isProcedureTarget,
  canSaveProcedure,
  findProcedureDateProblem,
  firstProcedureFrom,
  formatProcedureDate,
  hasProcedureChanges,
  isMissingProcedureNoticeNeeded,
  isProcedureLate,
  proceduresForNextYear,
} from '@core/ledger'
import type { ProcedureInput } from '@core/ledger'
import type { Filing, OfficeFile, Procedure, YearFile } from '@core/model'
import { createSampleOffice, createSampleYear } from './fixtures/sampleBook'

// 事務手続の書類（要件定義.md 5.11、保存形式.md 3.6）の、画面に依らない決まり。

const INPUT: ProcedureInput = { operator: '架空 太郎', deadline: '取引の翌月末まで', location: '事務所のパソコン', other: '' }

function procedure(from: string, edit: Partial<ProcedureInput> = {}): Procedure {
  return { from, ...INPUT, ...edit }
}

describe('入力の期限の選択肢と、初めに入れておく値', () => {
  it('選択肢は2つで、その下が「その他（自由記入）」', () => {
    expect(PROCEDURE_DEADLINE_CHOICES).toEqual(['取引の翌月末まで', '取引の日から2か月以内'])
    expect(FREE_DEADLINE).toBe('その他（自由記入）')
  })

  it('入力の期限は「取引の日から2か月以内」、担当者・保存場所・その他は空', () => {
    expect(INITIAL_PROCEDURE_INPUT).toEqual({ operator: '', deadline: '取引の日から2か月以内', location: '', other: '' })
  })
})

describe('初めての書類の、適用する日の初めの値', () => {
  it.each([
    [2027, '2027-01-01'],
    [2030, '2030-01-01'],
    [2026, '2027-01-01'],
    [2024, '2027-01-01'],
  ])('%i年の年度は %s', (year, expected) => {
    expect(firstProcedureFrom(year)).toBe(expected)
  })
})

describe('適用する日の表示', () => {
  it.each([
    ['2027-01-01', '2027年1月1日'],
    ['2027-05-10', '2027年5月10日'],
    ['2027-12-31', '2027年12月31日'],
  ])('%s は %s', (date, expected) => {
    expect(formatProcedureDate(date)).toBe(expected)
  })
})

describe('適用する日の間違い', () => {
  const TWO = [procedure('2027-01-01'), procedure('2027-05-10')]

  it('初めての書類は、どの日付でも使える', () => {
    for (const from of ['2026-12-01', '2027-01-01', '2027-05-01', '2028-02-01']) expect(findProcedureDateProblem([], from, 'fix')).toBeNull()
  })

  it.each([
    ['', 'empty'],
    ['0002-01-01', 'invalidYear'],
    ['0202-01-01', 'invalidYear'],
  ])('入っていなければ empty、年が4桁でなければ invalidYear（%s は %s）', (from, type) => {
    expect(findProcedureDateProblem([], from, 'fix')).toEqual({ type })
    expect(findProcedureDateProblem(TWO, from, 'next')).toEqual({ type })
  })

  it('次の書類は、最後の書類より後の日付だけを使える', () => {
    expect(findProcedureDateProblem(TWO, '2027-05-10', 'next')).toEqual({ type: 'notAfterPrevious', previous: '2027-05-10' })
    expect(findProcedureDateProblem(TWO, '2027-05-11', 'next')).toBeNull()
  })

  it('修正は、1つ前の書類より後の日付だけを使える。書類が1つなら、どの日付でも使える', () => {
    expect(findProcedureDateProblem(TWO, '2027-01-01', 'fix')).toEqual({ type: 'notAfterPrevious', previous: '2027-01-01' })
    expect(findProcedureDateProblem(TWO, '2027-01-02', 'fix')).toBeNull()
    expect(findProcedureDateProblem([procedure('2027-01-01')], '2026-05-01', 'fix')).toBeNull()
  })
})

describe('「保存」を押せるか', () => {
  it('書類が無いとき、担当者と保存場所を書けば押せる。初めの値のままでは押せない', () => {
    const initial: Procedure = { from: '2027-01-01', ...INITIAL_PROCEDURE_INPUT }
    expect(canSaveProcedure([], initial, 'fix')).toBe(false)
    expect(canSaveProcedure([], { ...initial, operator: '架空 太郎', location: '事務所のパソコン' }, 'fix')).toBe(true)
  })

  it.each<[string, Partial<Procedure>]>([
    ['適用する日が空', { from: '' }],
    ['担当者が空', { operator: '' }],
    ['担当者が空白だけ', { operator: '　 ' }],
    ['入力の期限が空（「その他（自由記入）」で何も書いていない）', { deadline: '' }],
    ['入力の期限が空白だけ', { deadline: ' ' }],
    ['保存場所が空', { location: '' }],
  ])('%sなら押せない', (_label, edit) => {
    expect(canSaveProcedure([procedure('2027-01-01')], { ...procedure('2027-06-01'), other: '変えた', ...edit }, 'fix')).toBe(false)
    expect(canSaveProcedure([procedure('2027-01-01')], { ...procedure('2027-06-01'), other: '変えた', ...edit }, 'next')).toBe(false)
  })

  it('その他だけが空なら押せる', () => {
    expect(canSaveProcedure([], procedure('2027-01-01'), 'fix')).toBe(true)
  })

  it('修正では、最後の書類と同じ内容なら押せない', () => {
    expect(canSaveProcedure([procedure('2027-01-01')], procedure('2027-01-01'), 'fix')).toBe(false)
  })

  it.each<[string, Partial<Procedure>]>([
    ['適用する日', { from: '2027-05-01' }],
    ['担当者', { operator: '架空 花子' }],
    ['入力の期限', { deadline: '取引の翌月10日まで' }],
    ['保存場所', { location: '架空の外付けディスク' }],
    ['その他', { other: '領収書は月ごとに分ける。' }],
  ])('修正では、%sを変えれば押せる', (_label, edit) => {
    expect(canSaveProcedure([procedure('2027-01-01')], { ...procedure('2027-01-01'), ...edit }, 'fix')).toBe(true)
  })

  it('次の書類は、前の書類より後の日付でなければ押せない', () => {
    expect(canSaveProcedure([procedure('2027-01-01')], procedure('2027-01-01', { operator: '架空 花子' }), 'next')).toBe(false)
    expect(canSaveProcedure([procedure('2027-01-01')], procedure('2027-06-01', { operator: '架空 花子' }), 'next')).toBe(true)
  })
})

describe('保存する書類の並び', () => {
  it.each(['fix', 'next'] as const)('書類が無ければ、入れた日付の書類を1つ作る（%s）', (mode) => {
    expect(applyProcedureChange([], procedure('2027-05-01'), mode)).toEqual([procedure('2027-05-01')])
  })

  it('次の書類は最後に足し、前の書類は残す', () => {
    const before = [procedure('2027-01-01')]

    expect(applyProcedureChange(before, procedure('2027-06-01', { operator: '架空 花子' }), 'next')).toEqual([
      procedure('2027-01-01'),
      procedure('2027-06-01', { operator: '架空 花子' }),
    ])
    expect(before).toEqual([procedure('2027-01-01')])
  })

  it('修正は、最後の書類だけを、適用する日も含めて書き換える', () => {
    const before = [procedure('2027-01-01'), procedure('2027-05-10')]

    expect(applyProcedureChange(before, procedure('2027-06-01', { location: '架空の外付けディスク' }), 'fix')).toEqual([
      procedure('2027-01-01'),
      procedure('2027-06-01', { location: '架空の外付けディスク' }),
    ])
  })

  it('その他の改行は、そのまま持つ', () => {
    const other = '領収書は月ごとに分ける。\n請求書は年ごとに分ける。'

    expect(applyProcedureChange([], procedure('2027-01-01', { other }), 'fix')[0].other).toBe(other)
  })
})

describe('1月1日を過ぎても、まだ保存していないときの案内', () => {
  it.each<[string, number, Procedure[], string, boolean]>([
    ['2027年の年度で書類が無く、今日が1月1日', 2027, [], '2027-01-01', false],
    ['2027年の年度で書類が無く、今日が1月2日', 2027, [], '2027-01-02', true],
    ['2027年の年度で書類があり、今日が5月10日', 2027, [procedure('2027-01-01')], '2027-05-10', false],
    ['2026年の年度で書類が無く、今日が2026年12月18日', 2026, [], '2026-12-18', false],
    ['2026年の年度で書類が無く、今日が2027年5月10日', 2026, [], '2027-05-10', false],
    ['2028年の年度で書類が無く、今日が1月2日', 2028, [], '2028-01-02', true],
  ])('%s', (_label, year, procedures, today, expected) => {
    expect(isProcedureLate(year, procedures, today)).toBe(expected)
  })
})

describe('新しい帳簿を作った直後の窓を出すか', () => {
  function books(year: number, filing: Filing, procedures: Procedure[]): { office: OfficeFile; year: YearFile } {
    return { office: { ...createSampleOffice(), procedures }, year: { ...createSampleYear(), year, filing } }
  }

  it.each<[string, number, Filing, Procedure[], boolean]>([
    ['2027年の青色申告で、書類が無い', 2027, 'blue', [], true],
    ['2030年の青色申告で、書類が無い', 2030, 'blue', [], true],
    ['書類がある（前の年の書類を引き継いだ）', 2027, 'blue', [procedure('2027-01-01')], false],
    ['白色申告', 2027, 'white', [], false],
    ['2026年の青色申告で、書類が無い', 2026, 'blue', [], true],
  ])('%s', (_label, yearNumber, filing, procedures, expected) => {
    const { office, year } = books(yearNumber, filing, procedures)

    expect(isMissingProcedureNoticeNeeded(office, year)).toBe(expected)
  })
})

describe('書類を持つ年度か', () => {
  it.each<[Filing, boolean]>([
    ['blue', true],
    ['white', false],
  ])('%s は %s', (filing, expected) => {
    expect(isProcedureTarget({ filing })).toBe(expected)
  })
})

describe('書類の中身', () => {
  it('年度の初めの書類は「…からの帳簿に適用する。」で、項目1〜5に入れた内容が入る。作成日は書かない', () => {
    const document = buildProcedureDocument({ officeName: '架空の事業所', procedure: procedure('2027-01-01'), isFirst: true })

    expect(document).toEqual({
      titleLines: ['国税関係帳簿に係る電子計算機処理に関する', '事務手続を明らかにした書類'],
      officeName: '架空の事業所',
      applyLine: '2027年1月1日からの帳簿に適用する。',
      applyInputRange: { start: 0, end: 9 },
      sections: [
        { heading: '1　入力担当者', body: '仕訳の入力は、領収書や請求書などの書類に基づいて、架空 太郎が行う。', inputRange: { start: 25, end: 30 } },
        { heading: '2　入力の期限', body: '入力担当者は、取引の翌月末までに仕訳を入力する。', inputRange: { start: 7, end: 15 } },
        { heading: '3　入力した内容の確認', body: '入力担当者は、仕訳を入力した日に内容を確認し、誤りがあれば速やかに訂正する。', inputRange: null },
        {
          heading: '4　訂正と削除',
          body: 'あとから誤りを見つけたときは、入力担当者が訂正または削除する。訂正・削除した日時と、変更前・変更後の内容は、会計アプリ「林檎の経理帳」の「訂正・削除の履歴」に残す。',
          inputRange: null,
        },
        {
          heading: '5　帳簿の保存',
          body: '入力担当者は、仕訳日記帳と総勘定元帳のデータを、事務所のパソコンに、法律で決められた期間保存する。その間は、画面と印刷ですぐに出せるようにしておく。',
          inputRange: { start: 24, end: 32 },
        },
      ],
    })
  })

  it('途中から変えた書類は「…から適用する。」', () => {
    expect(buildProcedureDocument({ officeName: '架空の事業所', procedure: procedure('2027-05-10'), isFirst: false }).applyLine).toBe('2027年5月10日から適用する。')
  })

  it('適用する日がまだ空なら、日付の無い文と空の範囲になる', () => {
    const document = buildProcedureDocument({ officeName: '架空の事業所', procedure: procedure(''), isFirst: false })

    expect(document.applyLine).toBe('から適用する。')
    expect(document.applyInputRange).toEqual({ start: 0, end: 0 })
  })

  it('その他があれば最後に6の項目で出し、改行はそのまま持つ', () => {
    const other = '領収書は月ごとに分ける。\n請求書は年ごとに分ける。'

    const { sections } = buildProcedureDocument({ officeName: '架空の事業所', procedure: procedure('2027-01-01', { other }), isFirst: true })

    expect(sections.at(-1)).toEqual({ heading: '6　その他', body: other, inputRange: null })
  })

  it('その他が空白だけなら6の項目を出さない', () => {
    const { sections } = buildProcedureDocument({ officeName: '架空の事業所', procedure: procedure('2027-01-01', { other: ' \n　' }), isFirst: true })

    expect(sections.map((section) => section.heading)).not.toContain('6　その他')
  })

  it.each([
    ['担当者', { operator: '' }, '仕訳の入力は、領収書や請求書などの書類に基づいて、'],
    ['入力の期限', { deadline: ' 　' }, '入力担当者は、'],
    ['保存場所', { location: '' }, '入力担当者は、仕訳日記帳と総勘定元帳のデータを、'],
  ])('%sが空なら、その項目の、入れた内容の範囲が空になる', (_, change, before) => {
    const { sections } = buildProcedureDocument({ officeName: '架空の事業所', procedure: procedure('2027-01-01', change), isFirst: true })

    const blanks = sections.flatMap(({ body, inputRange }) =>
      inputRange !== null && body.slice(inputRange.start, inputRange.end).trim() === '' ? [body.slice(0, inputRange.start)] : [],
    )
    expect(blanks).toEqual([before])
  })
})

describe('入れている内容が変わっているか', () => {
  it.each<[string, Partial<Procedure>, boolean]>([
    ['同じ内容', {}, false],
    ['適用する日', { from: '2027-05-01' }, true],
    ['担当者', { operator: '架空 花子' }, true],
    ['入力の期限', { deadline: '取引の翌月10日まで' }, true],
    ['保存場所', { location: '架空の外付けディスク' }, true],
    ['その他', { other: '架空の決まり' }, true],
  ])('もとの値から%s', (_label, edit, expected) => {
    expect(hasProcedureChanges({ ...procedure('2027-01-01'), ...edit }, procedure('2027-01-01'))).toBe(expected)
  })
})

describe('翌年の帳簿へ写す書類', () => {
  const froms = (procedures: readonly Procedure[]): string[] => procedures.map((item) => item.from)

  it('書類が無ければ、何も写さない', () => {
    expect(proceduresForNextYear([], 2027)).toEqual([])
  })

  it('翌年の1月1日に使っているもの（その日以前の最後のもの）と、それより後のものを写す', () => {
    const procedures = [procedure('2026-01-01'), procedure('2026-07-01'), procedure('2027-03-01')]
    expect(froms(proceduresForNextYear(procedures, 2027))).toEqual(['2026-07-01', '2027-03-01'])
  })

  it('翌年の1月1日から使う書類は、その日に使っているものとして写し、それより前のものは写さない', () => {
    const procedures = [procedure('2026-01-01'), procedure('2027-01-01')]
    expect(froms(proceduresForNextYear(procedures, 2027))).toEqual(['2027-01-01'])
  })

  it('どの書類も翌年の1月1日より後なら、全部写す', () => {
    const procedures = [procedure('2027-02-01'), procedure('2027-08-01')]
    expect(froms(proceduresForNextYear(procedures, 2027))).toEqual(['2027-02-01', '2027-08-01'])
  })

  it('写す書類の中身は変えない', () => {
    const procedures = [procedure('2026-01-01', { other: '架空の決まり' })]
    expect(proceduresForNextYear(procedures, 2027)).toEqual(procedures)
  })
})
