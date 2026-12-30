import { describe, expect, it } from 'vitest'
import type { TransferFieldPosition } from '@core/input'
import type { BookmarkProblem, CashbookRowState, TransferVoucherState } from '@core/ledger'
import {
  NAME_MISSING_MESSAGE,
  bookmarkInputAlert,
  cashbookColumnAlerts,
  draftRowAlert,
  draftTransferAlerts,
  draftTransferRowMessage,
  editingRowAlerts,
  editingTransferAlerts,
  errorMessage,
  transferLineAlerts,
  withUnknownTransferTexts,
} from '../../src/components/inputMessages'

// 欄の下に出す理由の文言と、どの欄の下に出すか（要件定義.md 4章「確定と間違い」）。
// 句点は、1文なら付けず、2文以上なら全部の文に付ける（order「制約」）。

function stateOf(overrides: Partial<CashbookRowState>): CashbookRowState {
  return { date: { isValid: true, date: '2026-05-03' }, amount: null, allocation: null, missing: [], errors: [], canConfirm: false, isEmpty: false, ...overrides }
}

describe('間違いの文言', () => {
  it('日付', () => {
    expect(errorMessage({ field: 'date', error: 'invalidDay', month: 2, day: 30 })).toBe('2月30日はありません。日付を修正してください。')
    expect(errorMessage({ field: 'date', error: 'invalidMonth', month: 13 })).toBe('13月はありません。日付を修正してください。')
    expect(errorMessage({ field: 'date', error: 'invalidFormat' })).toBe('日付は 1/1 か 101 の形で入れてください')
  })

  it('金額', () => {
    expect(errorMessage({ field: 'expense', error: 'invalidFormat' })).toBe('金額は数字で入れてください')
    expect(errorMessage({ field: 'income', error: 'outOfRange' })).toBe('金額は1〜99,999,999,999の範囲で入れてください')
    expect(errorMessage({ field: 'amount', error: 'bothSides' })).toBe('収入か支出の片方だけに入れてください')
  })
})

describe('理由を出す欄', () => {
  it('入力途中の行は、足りない欄を1つの文にまとめ、いちばん左の欄の下から出す。赤い枠にする欄は全部返す', () => {
    expect(draftRowAlert(stateOf({ missing: ['date', 'counterpart', 'amount'] }), null)).toEqual({
      fields: ['date', 'counterpart', 'expense'],
      alert: { field: 'date', message: '日付・相手科目・金額を入れてください' },
    })
    // 金額は、相手科目が貸方の科目なら収入の下、それ以外は支出の下
    expect(draftRowAlert(stateOf({ missing: ['amount'] }), { side: 'credit', hasSubAccounts: false })).toEqual({
      fields: ['income'],
      alert: { field: 'income', message: '金額を入れてください' },
    })
  })

  it('間違いもあるときは、句点を付けて1つにつなげる', () => {
    const state = stateOf({ missing: ['counterpart', 'amount'], errors: [{ field: 'date', error: 'invalidFormat' }] })

    expect(draftRowAlert(state, null)).toEqual({
      fields: ['date', 'counterpart', 'expense'],
      alert: { field: 'date', message: '相手科目・金額を入れてください。日付は 1/1 か 101 の形で入れてください。' },
    })
  })

  it('入力している最中の行は、足りない欄の理由を出さず、離れた欄の間違いだけを出す', () => {
    const state = stateOf({
      missing: ['counterpart'],
      errors: [
        { field: 'date', error: 'invalidDay', month: 2, day: 30 },
        { field: 'expense', error: 'invalidFormat' },
      ],
    })

    expect(editingRowAlerts(state, null, new Set(['date']), false)).toEqual([{ field: 'date', message: '2月30日はありません。日付を修正してください。' }])
    expect(editingRowAlerts(state, null, new Set(), false)).toEqual([])
  })
})

describe('出納帳の理由を出す列', () => {
  it('欄を、表の列（番号・日付・相手科目・補助科目・摘要・収入・支出・残高）の位置にする', () => {
    const alerts = (['date', 'counterpart', 'subAccount', 'text', 'income', 'expense'] as const).map((field) => ({ field, message: `${field}の理由` }))

    expect(cashbookColumnAlerts(alerts)).toEqual([
      { column: 2, message: 'dateの理由' },
      { column: 3, message: 'counterpartの理由' },
      { column: 4, message: 'subAccountの理由' },
      { column: 5, message: 'textの理由' },
      { column: 6, message: 'incomeの理由' },
      { column: 7, message: 'expenseの理由' },
    ])
  })
})

// 振替伝票の理由（order「人の決定3」「manager が決めた細部」）。
function transferStateOf(overrides: Partial<TransferVoucherState>): TransferVoucherState {
  return {
    date: { isValid: true, date: '2026-05-03' },
    missing: [],
    errors: [],
    debitTotal: 0,
    creditTotal: 0,
    difference: 0,
    canConfirm: false,
    isEmpty: false,
    ...overrides,
  }
}

describe('振替伝票の理由', () => {
  it('足りない欄は、短い形の文で、その欄に出す。摘要だけの行は、借方科目に出す', () => {
    const state = transferStateOf({
      missing: [
        { field: 'date' },
        { field: 'account', lineIndex: 0, side: 'debit' },
        { field: 'account', lineIndex: 0, side: 'credit' },
        { field: 'amount', lineIndex: 1, side: 'credit' },
        { field: 'entry', lineIndex: 2 },
      ],
    })

    expect(draftTransferAlerts(state, [])).toEqual([
      { position: { field: 'date' }, message: '日付を入れてください' },
      { position: { field: 'account', lineIndex: 0, side: 'debit' }, message: '借方科目を入れてください' },
      { position: { field: 'account', lineIndex: 0, side: 'credit' }, message: '貸方科目を入れてください' },
      { position: { field: 'amount', lineIndex: 1, side: 'credit' }, message: '金額を入れてください' },
      { position: { field: 'account', lineIndex: 2, side: 'debit' }, message: '借方科目を入れてください' },
    ])
  })

  it('日付と金額の間違いは、出納帳と同じ文で、足りない欄のあとに出す', () => {
    const state = transferStateOf({
      missing: [{ field: 'amount', lineIndex: 0, side: 'debit' }],
      errors: [
        { field: 'date', error: 'invalidDay', month: 2, day: 30 },
        { field: 'amount', lineIndex: 1, side: 'credit', error: 'invalidFormat' },
        { field: 'amount', lineIndex: 1, side: 'debit', error: 'outOfRange' },
      ],
    })

    expect(draftTransferAlerts(state, []).slice(1)).toEqual([
      { position: { field: 'date' }, message: '2月30日はありません。日付を修正してください。' },
      { position: { field: 'amount', lineIndex: 1, side: 'credit' }, message: '金額は数字で入れてください' },
      { position: { field: 'amount', lineIndex: 1, side: 'debit' }, message: '金額は1〜99,999,999,999の範囲で入れてください' },
    ])
  })

  it('入力している最中は、足りない欄の理由を出さず、離れた欄の間違いだけを出す', () => {
    const state = transferStateOf({
      missing: [{ field: 'date' }],
      errors: [
        { field: 'amount', lineIndex: 0, side: 'debit', error: 'invalidFormat' },
        { field: 'amount', lineIndex: 0, side: 'credit', error: 'invalidFormat' },
      ],
    })
    const isCreditAmount = (position: TransferFieldPosition): boolean => position.field === 'amount' && position.side === 'credit'

    expect(editingTransferAlerts(state, isCreditAmount, false)).toEqual([{ position: { field: 'amount', lineIndex: 0, side: 'credit' }, message: '金額は数字で入れてください' }])
    expect(editingTransferAlerts(state, () => false, false)).toEqual([])
  })

  // 出納帳の、入力途中の振替伝票の赤い行の下に出す文（Issue 旧#28、InputStates.dc.html の8）。差額には符号を付けず、文との間は全角の空白
  it.each([
    ['借方が多い', 1000, '差額 1,000　借方と貸方の合計を合わせてください'],
    ['貸方が多い', -1000, '差額 1,000　借方と貸方の合計を合わせてください'],
    ['貸借が合っている', 0, '入力途中の伝票です'],
  ])('出納帳の赤い行の下の文（%s）', (_label, difference, expected) => {
    const state = transferStateOf({ difference })

    expect(draftTransferRowMessage(state)).toBe(expected)
  })

  it('行の下に出す理由は、その行の分だけを、表の列（借方科目・補助科目・借方金額・貸方科目・補助科目・貸方金額・摘要）の位置にする', () => {
    const at = (position: TransferFieldPosition) => ({ position, message: `${position.field}の理由` })
    const alerts = [
      at({ field: 'date' }),
      at({ field: 'account', lineIndex: 1, side: 'debit' }),
      at({ field: 'subAccount', lineIndex: 1, side: 'debit' }),
      at({ field: 'amount', lineIndex: 1, side: 'debit' }),
      at({ field: 'account', lineIndex: 1, side: 'credit' }),
      at({ field: 'subAccount', lineIndex: 1, side: 'credit' }),
      at({ field: 'amount', lineIndex: 1, side: 'credit' }),
      at({ field: 'text', lineIndex: 1 }),
      at({ field: 'amount', lineIndex: 2, side: 'credit' }),
    ]

    expect(transferLineAlerts(alerts, 1).map((alert) => alert.column)).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(transferLineAlerts(alerts, 2)).toEqual([{ column: 6, message: 'amountの理由' }])
    expect(transferLineAlerts(alerts, 0)).toEqual([])
  })

  // Issue 旧#72 の13。候補から選んでいない文字のある欄は、その文字を出した理由にして、「入れてください」「選んでください」を重ねない
  describe('振替伝票の、候補から選んでいない文字', () => {
    const date = { position: { field: 'date' }, message: '日付を入れてください' } as const
    const debitAccount = { position: { field: 'account', lineIndex: 0, side: 'debit' }, message: '借方科目を入れてください' } as const
    const creditSubAccount = { position: { field: 'subAccount', lineIndex: 0, side: 'credit' }, message: '補助科目を選んでください' } as const
    const otherLineAmount = { position: { field: 'amount', lineIndex: 1, side: 'debit' }, message: '金額を入れてください' } as const
    const creditAccountText = { position: { field: 'account', lineIndex: 0, side: 'credit' }, text: 'ほげほげ', isCandidateName: false } as const
    const creditSubAccountText = { position: { field: 'subAccount', lineIndex: 0, side: 'credit' }, text: 'ふが', isCandidateName: false } as const

    it('文字が無ければ、理由をそのまま返す', () => {
      expect(withUnknownTransferTexts([debitAccount, date], [], () => true)).toEqual([debitAccount, date])
    })

    it('勘定科目の文字は、その欄の理由にして、日付の理由のすぐ後ろに置く。同じ行のほかの欄（金額だけを入れた側の科目）とほかの行の理由は残す', () => {
      expect(withUnknownTransferTexts([date, debitAccount, otherLineAmount], [creditAccountText], () => true)).toEqual([
        date,
        { position: creditAccountText.position, message: '「ほげほげ」という勘定科目はありません' },
        debitAccount,
        otherLineAmount,
      ])
    })

    it('文字のある欄そのものの「入れてください」は、重ねない', () => {
      const creditAccount = { position: creditAccountText.position, message: '貸方科目を入れてください' } as const

      expect(withUnknownTransferTexts([creditAccount], [creditAccountText], () => true)).toEqual([
        { position: creditAccountText.position, message: '「ほげほげ」という勘定科目はありません' },
      ])
    })

    it('補助科目の文字は、その欄の「補助科目を選んでください」の代わりに出す', () => {
      expect(withUnknownTransferTexts([creditSubAccount], [creditSubAccountText], () => true)).toEqual([
        { position: creditSubAccountText.position, message: '「ふが」という補助科目はありません' },
      ])
    })

    it('まだ出さない欄（離れていない欄）の文字は、理由にしない。その欄の「選んでください」も出さない', () => {
      expect(withUnknownTransferTexts([date, debitAccount, creditSubAccount], [creditAccountText, creditSubAccountText], () => false)).toEqual([date, debitAccount])
    })

    // 借方も貸方も入っていない行（摘要だけ）の理由は、何も打っていない借方科目の下に出るので、文字のある行では出さない
    it('摘要と文字だけの行では、借方科目の「入れてください」を出さない。文字の無い行では出す', () => {
      const state = transferStateOf({ missing: [{ field: 'entry', lineIndex: 0 }, { field: 'entry', lineIndex: 1 }] })

      expect(draftTransferAlerts(state, [creditAccountText])).toEqual([
        { position: { field: 'account', lineIndex: 1, side: 'debit' }, message: '借方科目を入れてください' },
      ])
      expect(draftTransferAlerts(state, [])).toHaveLength(2)
    })

    it('金額だけを入れた側の科目の「入れてください」は、同じ行に文字があっても出す', () => {
      const state = transferStateOf({ missing: [{ field: 'account', lineIndex: 0, side: 'debit' }] })

      expect(withUnknownTransferTexts(draftTransferAlerts(state, [creditAccountText]), [creditAccountText], () => true)).toEqual([
        { position: creditAccountText.position, message: '「ほげほげ」という勘定科目はありません' },
        debitAccount,
      ])
    })

    // 候補の名前と全部一致する文字（選んでいないだけ）は、「ありません」にしないので、打った側の「科目を入れてください」にする
    describe('借方も貸方も入っていない行に、候補の名前と全部一致する文字があるとき', () => {
      const entryState = transferStateOf({ missing: [{ field: 'entry', lineIndex: 0 }] })
      const exactText = (side: 'debit' | 'credit') => ({ position: { field: 'account', lineIndex: 0, side }, text: '現金', isCandidateName: true }) as const
      const creditAccount = { position: { field: 'account', lineIndex: 0, side: 'credit' }, message: '貸方科目を入れてください' } as const

      it('貸方科目の文字なら、貸方科目にだけ「貸方科目を入れてください」を出す（何も打っていない借方には出さない）', () => {
        expect(draftTransferAlerts(entryState, [exactText('credit')])).toEqual([creditAccount])
      })

      it('借方科目の文字なら、借方科目にだけ「借方科目を入れてください」を出す', () => {
        expect(draftTransferAlerts(entryState, [exactText('debit')])).toEqual([debitAccount])
      })

      it('両方の科目にあれば、借方・貸方の順に出す', () => {
        expect(draftTransferAlerts(entryState, [exactText('credit'), exactText('debit')])).toEqual([debitAccount, creditAccount])
      })

      it('日付も足りなければ、日付の理由が先', () => {
        const state = transferStateOf({ missing: [{ field: 'date' }, { field: 'entry', lineIndex: 0 }] })

        expect(draftTransferAlerts(state, [exactText('credit')])).toEqual([date, creditAccount])
      })

      it('金額だけを入れた借方の反対の、貸方科目の文字なら、貸方、借方の順に、それぞれの「科目を入れてください」を出す（文字の残っている欄を先に直す）', () => {
        const state = transferStateOf({ missing: [{ field: 'account', lineIndex: 0, side: 'debit' }] })

        expect(draftTransferAlerts(state, [exactText('credit')])).toEqual([creditAccount, debitAccount])
      })

      it('金額だけを入れた借方の、借方科目の文字なら、借方科目の「借方科目を入れてください」を1つだけ出す', () => {
        const state = transferStateOf({ missing: [{ field: 'account', lineIndex: 0, side: 'debit' }] })

        expect(draftTransferAlerts(state, [exactText('debit')])).toEqual([debitAccount])
      })

      it('足りない欄の無い行（足しただけの行）の貸方科目の文字でも、その行の貸方科目に「貸方科目を入れてください」を出す', () => {
        const state = transferStateOf({ missing: [] })
        const secondLineText = { position: { field: 'account', lineIndex: 1, side: 'credit' }, text: '現金', isCandidateName: true } as const

        expect(draftTransferAlerts(state, [secondLineText])).toEqual([{ position: secondLineText.position, message: '貸方科目を入れてください' }])
      })

      it('借方に全部一致する文字、貸方に候補に無い文字なら、貸方に「ありません」、借方に「借方科目を入れてください」を出す', () => {
        const texts = [exactText('debit'), creditAccountText]

        expect(withUnknownTransferTexts(draftTransferAlerts(entryState, texts), [creditAccountText], () => true)).toEqual([
          { position: creditAccountText.position, message: '「ほげほげ」という勘定科目はありません' },
          debitAccount,
        ])
      })
    })
  })
})

// 先頭が式の記号の摘要の理由（要件定義.md 4章「確定と間違い」、InputStates.dc.html の5、Issue 旧#35）。
// 入れた記号を出し、1文なので句点を付けない。
describe('先頭が式の記号の摘要', () => {
  it.each(['=', '+', '-', '＝', '＋', '－', '−'])('文言は、入れた記号（%s）を出す', (symbol) => {
    expect(errorMessage({ field: 'text', error: 'leadingFormulaSymbol', symbol })).toBe(`摘要の先頭に「${symbol}」は使えません`)
    expect(errorMessage({ field: 'text', lineIndex: 0, error: 'leadingFormulaSymbol', symbol })).toBe(`摘要の先頭に「${symbol}」は使えません`)
  })

  it('出納帳の入力途中の行では、摘要の欄（表の5列目）の下に出す', () => {
    const state = stateOf({ errors: [{ field: 'text', error: 'leadingFormulaSymbol', symbol: '－' }] })

    const { fields, alert } = draftRowAlert(state, null)

    expect(fields).toEqual(['text'])
    expect(alert).toEqual({ field: 'text', message: '摘要の先頭に「－」は使えません' })
    expect(cashbookColumnAlerts(alert === null ? [] : [alert])).toEqual([{ column: 5, message: '摘要の先頭に「－」は使えません' }])
  })

  it('出納帳で入力している最中は、摘要の欄を離れたあとだけ出す', () => {
    const state = stateOf({ errors: [{ field: 'text', error: 'leadingFormulaSymbol', symbol: '=' }] })

    expect(editingRowAlerts(state, null, new Set(['text']), false)).toEqual([{ field: 'text', message: '摘要の先頭に「=」は使えません' }])
    expect(editingRowAlerts(state, null, new Set(['date', 'counterpart']), false)).toEqual([])
  })

  it('振替伝票では、その行の摘要の欄（表の7列目）の下に出す', () => {
    const state = transferStateOf({ errors: [{ field: 'text', lineIndex: 1, error: 'leadingFormulaSymbol', symbol: '＋' }] })

    const alerts = draftTransferAlerts(state, [])

    expect(alerts).toEqual([{ position: { field: 'text', lineIndex: 1 }, message: '摘要の先頭に「＋」は使えません' }])
    expect(transferLineAlerts(alerts, 1)).toEqual([{ column: 7, message: '摘要の先頭に「＋」は使えません' }])
    expect(transferLineAlerts(alerts, 0)).toEqual([])
  })

  it('振替伝票で入力している最中は、その行の摘要の欄を離れたあとだけ出す', () => {
    const state = transferStateOf({ errors: [{ field: 'text', lineIndex: 0, error: 'leadingFormulaSymbol', symbol: '−' }] })
    const isFirstText = (position: TransferFieldPosition): boolean => position.field === 'text' && position.lineIndex === 0

    expect(editingTransferAlerts(state, isFirstText, false)).toEqual([{ position: { field: 'text', lineIndex: 0 }, message: '摘要の先頭に「−」は使えません' }])
    expect(editingTransferAlerts(state, (position) => position.field === 'amount', false)).toEqual([])
  })

  it('出納帳で入力が帳簿にある確定した行のままなら、摘要の欄を離れても出さず、日付と金額の間違いは出す', () => {
    const state = stateOf({
      errors: [
        { field: 'date', error: 'invalidDay', month: 2, day: 30 },
        { field: 'text', error: 'leadingFormulaSymbol', symbol: '-' },
        { field: 'expense', error: 'invalidFormat' },
      ],
    })

    expect(editingRowAlerts(state, null, new Set(['date', 'text', 'expense']), true)).toEqual([
      { field: 'date', message: '2月30日はありません。日付を修正してください。' },
      { field: 'expense', message: '金額は数字で入れてください' },
    ])
  })

  it('振替伝票で入力が帳簿にある確定した中身のままなら、摘要の欄を離れても出さず、金額の間違いは出す', () => {
    const state = transferStateOf({
      errors: [
        { field: 'amount', lineIndex: 0, side: 'debit', error: 'invalidFormat' },
        { field: 'text', lineIndex: 0, error: 'leadingFormulaSymbol', symbol: '-' },
      ],
    })

    expect(editingTransferAlerts(state, () => true, true)).toEqual([{ position: { field: 'amount', lineIndex: 0, side: 'debit' }, message: '金額は数字で入れてください' }])
  })
})

// ブックマークの変更の画面で、保存できない理由を出す欄と文言（Issue 旧#32「欄の下に赤で理由を出す」）。
describe('ブックマークを保存できない理由', () => {
  it('名前が空なら、名前の欄の下に出す', () => {
    expect(NAME_MISSING_MESSAGE).toBe('名前を入れてください')
  })

  it.each<[string, BookmarkProblem, TransferFieldPosition, string]>([
    ['行が無いと、1行目の借方科目', { reason: 'noLines' }, { field: 'account', lineIndex: 0, side: 'debit' }, '借方科目を入れてください'],
    [
      '勘定科目を選んでいない貸方金額は、その行の貸方科目',
      { reason: 'missingAccount', position: { lineIndex: 2, side: 'credit' } },
      { field: 'account', lineIndex: 2, side: 'credit' },
      '貸方科目を入れてください',
    ],
    [
      '事業所に無い借方科目は、その行の借方科目',
      { reason: 'unknownAccount', position: { lineIndex: 1, side: 'debit' } },
      { field: 'account', lineIndex: 1, side: 'debit' },
      '事業所の勘定科目に無いものがあるので保存できません',
    ],
  ])('%s', (_label, problem, position, message) => {
    expect(bookmarkInputAlert(problem, transferStateOf({}))).toEqual({ position, message })
  })

  it.each([
    ['数字でない', 'invalidFormat', '金額は数字で入れてください'],
    ['範囲の外', 'outOfRange', '金額は1〜99,999,999,999の範囲で入れてください'],
  ] as const)('読めない金額（%s）は、その金額の欄の下に、伝票の金額の間違いと同じ文で出す', (_label, error, message) => {
    const state = transferStateOf({
      errors: [
        { field: 'amount', lineIndex: 0, side: 'debit', error: 'invalidFormat' },
        { field: 'amount', lineIndex: 1, side: 'credit', error },
      ],
    })

    expect(bookmarkInputAlert({ reason: 'invalidAmount', position: { lineIndex: 1, side: 'credit' } }, state)).toEqual({
      position: { field: 'amount', lineIndex: 1, side: 'credit' },
      message,
    })
  })

  it('先頭が式の記号の摘要は、その行の摘要の欄の下に、伝票の摘要の間違いと同じ文で出す', () => {
    const state = transferStateOf({ errors: [{ field: 'text', lineIndex: 2, error: 'leadingFormulaSymbol', symbol: '＝' }] })

    expect(bookmarkInputAlert({ reason: 'leadingFormulaSymbol', lineIndex: 2, symbol: '＝' }, state)).toEqual({
      position: { field: 'text', lineIndex: 2 },
      message: '摘要の先頭に「＝」は使えません',
    })
  })
})
