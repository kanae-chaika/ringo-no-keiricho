import { describe, expect, it } from 'vitest'
import {
  buildTransferVoucher,
  emptyTransferLineInput,
  emptyTransferVoucherInput,
  evaluateTransferVoucher,
  fillBalancingAmount,
  hasOnlyTransferDate,
  isSameTransferInput,
  isRecordedTransferLineRemoval,
  isSameVoucherContent,
  removeTransferLine,
  transferInputFromVoucher,
  transferLinesForTab,
  withSavedLineMarks,
  withTrailingBlankLine,
} from '@core/ledger'
import type { TransferVoucherInput } from '@core/ledger'
import type { Voucher, YearFile } from '@core/model'
import { accountByName, createInputYear, editAccount, subAccount } from './fixtures/inputBook'
import { blankLine, blankSide, closingInput, line, savedLine, side, voucherInput } from './fixtures/transferInput'

// 振替伝票の入力（保存形式.md 4.3、要件定義.md 5.4、docs/design/Furikae.dc.html）。
// 入力の判定・伝票の組み立て・入力への戻し・差額の自動入力・行の削除。

const BANK_A = 's_aaaaaaaaaaa1'

function createYear(): YearFile {
  return editAccount(createInputYear(), '普通預金', (account) => ({ ...account, subAccounts: [subAccount(BANK_A, 'A銀行', 'AGINKOU')] }))
}

const YEAR = createYear()
const COMMUNICATION = accountByName(YEAR, '通信費').id
const UTILITIES = accountByName(YEAR, '水道光熱費').id
const DEPOSIT = accountByName(YEAR, '普通預金').id
const CASH = accountByName(YEAR, '現金').id

const MAX_AMOUNT_INPUT = '99999999999'

const TIME = '2026-02-01T10:00:00+09:00'
const META = { id: 'v_aaaaaaaaaaa1', no: null, enteredAt: null, createdAt: TIME, updatedAt: TIME, kind: 'transfer', origin: null } as const

// 見本（Furikae.dc.html）の伝票。借方2行・貸方1行で、合計はどちらも 20,000
function balancedInput(): TransferVoucherInput {
  return voucherInput('1/31', [
    line(side(COMMUNICATION, '8,000'), side(DEPOSIT, '20,000', BANK_A), '1月分'),
    line(side(UTILITIES, '12,000'), blankSide(), '1月分の電気'),
  ])
}

describe('伝票の組み立て', () => {
  it('借方2行・貸方1行の合った入力は、確定した振替伝票になり、使っていない側は null になる', () => {
    expect(buildTransferVoucher(YEAR, balancedInput(), META)).toEqual({
      ...META,
      date: '2026-01-31',
      closing: false,
      draft: false,
      businessPercent: null,
      lines: [
        {
          debit: { accountId: COMMUNICATION, accountName: '通信費', subAccountId: null, subAccountName: null, amount: 8000 },
          credit: { accountId: DEPOSIT, accountName: '普通預金', subAccountId: BANK_A, subAccountName: 'A銀行', amount: 20000 },
          text: '1月分',
        },
        {
          debit: { accountId: UTILITIES, accountName: '水道光熱費', subAccountId: null, subAccountName: null, amount: 12000 },
          credit: null,
          text: '1月分の電気',
        },
      ],
    })
  })

  it('借方だけの行と貸方だけの行でも、合計が合えば確定する', () => {
    const input = voucherInput('1/31', [line(side(COMMUNICATION, '3000'), blankSide()), line(blankSide(), side(CASH, '3000'))])

    const voucher = buildTransferVoucher(YEAR, input, META)

    expect(voucher.draft).toBe(false)
    expect(voucher.lines).toMatchObject([
      { debit: { accountId: COMMUNICATION, amount: 3000 }, credit: null },
      { debit: null, credit: { accountId: CASH, amount: 3000 } },
    ])
  })

  it('入れていない日付・科目・金額は、代わりの値を入れずに null のまま入力途中にする', () => {
    const voucher = buildTransferVoucher(YEAR, voucherInput('', [line(side(null, '8000'), side(CASH), '途中')]), META)

    expect(voucher).toMatchObject({ draft: true, date: null })
    expect(voucher.lines).toEqual([
      {
        debit: { accountId: null, accountName: null, subAccountId: null, subAccountName: null, amount: 8000 },
        credit: { accountId: CASH, accountName: '現金', subAccountId: null, subAccountName: null, amount: null },
        text: '途中',
      },
    ])
  })

  it('読めない日付と金額は、null にして入力途中にする', () => {
    const voucher = buildTransferVoucher(YEAR, voucherInput('2/30', [line(side(COMMUNICATION, '12a'), side(CASH, '8000'))]), META)

    expect(voucher).toMatchObject({ draft: true, date: null, lines: [{ debit: { amount: null }, credit: { amount: 8000 } }] })
  })

  it('貸借の合計が違えば、欄がすべて入っていても入力途中にする', () => {
    const voucher = buildTransferVoucher(YEAR, voucherInput('1/31', [line(side(COMMUNICATION, '8000'), side(CASH, '7999'))]), META)

    expect(voucher.draft).toBe(true)
  })

  it('空の行は、最後でも途中でも伝票の行に入れない', () => {
    const [first, second] = balancedInput().lines

    const voucher = buildTransferVoucher(YEAR, voucherInput('1/31', [first, blankLine(), second, blankLine()]), META)

    expect(voucher.draft).toBe(false)
    expect(voucher.lines.map((item) => item.text)).toEqual(['1月分', '1月分の電気'])
  })

  it.each([
    ['そろった入力', balancedInput().lines],
    ['足りない欄のある入力', [line(side(COMMUNICATION), side(null))]],
  ])('決算整理の伝票は、%sでも、入れた日付によらず12月31日になる', (_label, lines) => {
    expect(buildTransferVoucher(YEAR, closingInput('5/3', lines), META)).toMatchObject({ closing: true, date: '2026-12-31' })
  })

  it('取り込みの伝票として組み立てると、kind と origin はそのまま残る', () => {
    const origin = { source: 'ringo', line: 12 } as const

    const voucher = buildTransferVoucher(YEAR, balancedInput(), { ...META, kind: 'import', origin })

    expect(voucher).toMatchObject({ kind: 'import', origin, draft: false })
  })
})

describe('伝票を入力の形に戻す', () => {
  it('日付・科目・補助科目・金額・摘要が入力に戻り、使っていない側と null の欄は空になる。行は保存してある行になる', () => {
    const voucher = buildTransferVoucher(
      YEAR,
      voucherInput('', [line(side(COMMUNICATION), side(DEPOSIT, '20000', BANK_A), '1月分'), line(side(null, '500'), blankSide())]),
      META,
    )

    expect(transferInputFromVoucher(voucher)).toEqual(
      voucherInput('', [savedLine(side(COMMUNICATION), side(DEPOSIT, '20000', BANK_A), '1月分'), savedLine(side(null, '500'), blankSide())]),
    )
  })

  it.each([
    ['合った伝票', balancedInput()],
    ['入力途中の伝票', voucherInput('', [line(side(null, '8000'), side(CASH), '途中')])],
    ['摘要だけの行がある伝票', voucherInput('1/31', [line(blankSide(), blankSide(), '摘要だけ')])],
    ['決算整理の伝票', closingInput('', balancedInput().lines)],
  ])('%sは、入力に戻して組み直しても同じ中身になる', (_label, input) => {
    const voucher = buildTransferVoucher(YEAR, input, META)

    const rebuilt = buildTransferVoucher(YEAR, transferInputFromVoucher(voucher), META)

    expect(isSameVoucherContent(rebuilt, voucher)).toBe(true)
  })

  // 科目が無く金額も読めない側は、科目も金額も null の側として保存される（保存形式.md 4.3）
  describe('科目も金額も無いまま保存された側', () => {
    const balanced = line(side(COMMUNICATION, '1000'), side(CASH, '1000'), '架空の通信費')
    const savedVoucher = buildTransferVoucher(YEAR, voucherInput('1/31', [balanced, line(side(null, '1a'), blankSide())]), META)

    it('入力途中の伝票として、科目も金額も null の側で保存される', () => {
      expect(savedVoucher).toMatchObject({
        draft: true,
        lines: [{}, { debit: { accountId: null, amount: null }, credit: null, text: '' }],
      })
    })

    it('入力に戻すと、使っている側のまま戻り、足りない欄として借方科目が挙がって、確定できない', () => {
      const restored = transferInputFromVoucher(savedVoucher)

      expect(restored.lines[1]).toEqual(savedLine({ ...blankSide(), isSavedBlank: true }, blankSide()))
      expect(evaluateTransferVoucher(restored, YEAR)).toMatchObject({
        canConfirm: false,
        difference: 0,
        missing: [{ field: 'account', lineIndex: 1, side: 'debit' }],
      })
    })

    it('入力に戻して何も変えずに組み直すと、入力途中のまま同じ中身になる', () => {
      const rebuilt = buildTransferVoucher(YEAR, withTrailingBlankLine(transferInputFromVoucher(savedVoucher)), META)

      expect(rebuilt.draft).toBe(true)
      expect(isSameVoucherContent(rebuilt, savedVoucher)).toBe(true)
    })

    it('側が null の行は、使っていない側に戻り、その側の足りない欄は挙がらない', () => {
      const voucher = buildTransferVoucher(YEAR, voucherInput('1/31', [line(side(COMMUNICATION, '3300'), blankSide(), '架空の文房具')]), META)

      const restored = transferInputFromVoucher(voucher)

      expect(restored.lines[0].credit).toEqual(blankSide())
      expect(evaluateTransferVoucher(restored, YEAR).missing).toEqual([])
    })

    it('その側に手を入れた入力（印を外した入力）は、空のままなら使っていない側になり、確定できる', () => {
      const restored = transferInputFromVoucher(savedVoucher)
      const touched = { ...restored, lines: [restored.lines[0], line(blankSide(), blankSide())] }

      expect(isSameTransferInput(restored, touched)).toBe(false)
      expect(evaluateTransferVoucher(touched, YEAR).canConfirm).toBe(true)
    })
  })
})

describe('入力の判定', () => {
  it('合った入力は、合計が等しく差額が0で、確定できる', () => {
    expect(evaluateTransferVoucher(balancedInput(), YEAR)).toEqual({
      date: { isValid: true, date: '2026-01-31' },
      missing: [],
      errors: [],
      debitTotal: 20000,
      creditTotal: 20000,
      difference: 0,
      canConfirm: true,
      isEmpty: false,
    })
  })

  it.each([
    ['借方が多い', '8000', '5000', 3000],
    ['貸方が多い', '5000', '8000', -3000],
  ])('%sときは、足りない欄が無くても確定できず、差額は借方 − 貸方になる', (_label, debit, credit, difference) => {
    const state = evaluateTransferVoucher(voucherInput('1/31', [line(side(COMMUNICATION, debit), side(CASH, credit))]), YEAR)

    expect(state).toMatchObject({ missing: [], errors: [], difference, canConfirm: false })
  })

  it('足りない欄を、入力の行の番号（空の行も数える）と側ごとに返す', () => {
    const input = voucherInput('', [line(side(null, '8000'), side(CASH, '8000')), blankLine(), line(blankSide(), side(CASH))])

    const { missing, errors, canConfirm } = evaluateTransferVoucher(input, YEAR)

    expect(missing).toHaveLength(3)
    expect(missing).toEqual(
      expect.arrayContaining([
        { field: 'date' },
        { field: 'account', lineIndex: 0, side: 'debit' },
        { field: 'amount', lineIndex: 2, side: 'credit' },
      ]),
    )
    expect(errors).toEqual([])
    expect(canConfirm).toBe(false)
  })

  it('補助科目のある勘定科目で、補助科目を選んでいなければ確定できず、足りない欄は補助科目', () => {
    const input = voucherInput('1/31', [line(side(COMMUNICATION, '8000'), side(DEPOSIT, '8000'))])

    expect(evaluateTransferVoucher(input, YEAR)).toMatchObject({ missing: [{ field: 'subAccount', lineIndex: 0, side: 'credit' }], difference: 0, canConfirm: false })
  })

  it('摘要だけの行は、その行の記入が足りない', () => {
    const input = voucherInput('1/31', [...balancedInput().lines, line(blankSide(), blankSide(), '摘要だけ')])

    expect(evaluateTransferVoucher(input, YEAR)).toMatchObject({ missing: [{ field: 'entry', lineIndex: 2 }], difference: 0, canConfirm: false })
  })

  it('行が1つも無い伝票は、最初の行の記入が足りない', () => {
    expect(evaluateTransferVoucher(voucherInput('1/31', [blankLine()]), YEAR)).toMatchObject({
      missing: [{ field: 'entry', lineIndex: 0 }],
      canConfirm: false,
    })
  })

  it('読めない日付と金額は、足りない欄ではなく間違いとして、行と側を付けて返す', () => {
    const input = voucherInput('2/30', [line(side(COMMUNICATION, '8000'), side(CASH, '8000')), line(side(UTILITIES, '12a'), side(CASH, '0'))])

    const { missing, errors, debitTotal, creditTotal, canConfirm } = evaluateTransferVoucher(input, YEAR)

    expect(missing).toEqual([])
    expect(errors).toHaveLength(3)
    expect(errors).toEqual(
      expect.arrayContaining([
        { field: 'date', error: 'invalidDay', month: 2, day: 30 },
        { field: 'amount', lineIndex: 1, side: 'debit', error: 'invalidFormat' },
        { field: 'amount', lineIndex: 1, side: 'credit', error: 'outOfRange' },
      ]),
    )
    expect({ debitTotal, creditTotal, canConfirm }).toEqual({ debitTotal: 8000, creditTotal: 8000, canConfirm: false })
  })

  it.each([
    ['空', ''],
    ['別の日', '5/3'],
    ['読めない日付', '2/30'],
  ])('決算整理では、日付の欄が%sでも12月31日として確定できる', (_label, dateInput) => {
    expect(evaluateTransferVoucher(closingInput(dateInput, balancedInput().lines), YEAR)).toMatchObject({
      date: { isValid: true, date: '2026-12-31' },
      missing: [],
      errors: [],
      canConfirm: true,
    })
  })

  it.each<[string, TransferVoucherInput, boolean]>([
    ['何も入っていない', voucherInput('', [blankLine()]), true],
    ['決算整理の印だけ', closingInput('', [blankLine()]), true],
    ['決算整理の印と、その日付だけ', closingInput('12/31', [blankLine()]), true],
    ['日付だけ', voucherInput('1/31', [blankLine()]), false],
    ['摘要だけ', voucherInput('', [line(blankSide(), blankSide(), '摘要')]), false],
    ['決算整理の印と科目', closingInput('', [line(side(CASH), blankSide())]), false],
    ['2行目の金額だけ', voucherInput('', [blankLine(), line(blankSide(), side(null, '100'))]), false],
  ])('%sの入力の isEmpty', (_label, input, isEmpty) => {
    expect(evaluateTransferVoucher(input, YEAR).isEmpty).toBe(isEmpty)
  })
})

// 先頭が式の記号の摘要は、必要な欄が空のときと同じく入力途中になる（要件定義.md 4章「確定と間違い」・5.4）。
// 理由は、その行の摘要の欄の間違いとして、入れた記号を持つ。
describe('先頭が式の記号の摘要', () => {
  // 見本の伝票の2行目の摘要だけを変えた入力
  function inputWithSecondText(text: string): TransferVoucherInput {
    const [first, second] = balancedInput().lines
    return voucherInput('1/31', [first, { ...second, text }])
  }

  it.each([
    ['=', '=架空の売上分'],
    ['+', '+追加分'],
    ['-', '-振込手数料'],
    ['＝', '＝架空の摘要'],
    ['＋', '＋追加分'],
    ['－', '－振込手数料'],
    ['−', '−架空の摘要'],
  ])('先頭が「%s」の摘要の行があれば、貸借が合っていても確定できず、その行の摘要の間違いが記号を持つ', (symbol, text) => {
    const state = evaluateTransferVoucher(inputWithSecondText(text), YEAR)

    expect(state).toMatchObject({ missing: [], difference: 0, canConfirm: false })
    expect(state.errors).toEqual([{ field: 'text', lineIndex: 1, error: 'leadingFormulaSymbol', symbol }])
  })

  it.each([
    ['先頭の @', '@架空の店名'],
    ['2文字目の -', '1-月分'],
    ['2文字目より後の −', 'a−b'],
    ['2文字目より後の ＋', '架空＋摘要'],
    ['先頭が空白', ' =1月分'],
  ])('%sの摘要は止めず、確定できる', (_label, text) => {
    expect(evaluateTransferVoucher(inputWithSecondText(text), YEAR)).toMatchObject({ errors: [], canConfirm: true })
  })

  it('記号の摘要の行が2つあれば、行ごとに間違いを返す', () => {
    const [first, second] = balancedInput().lines
    const input = voucherInput('1/31', [{ ...first, text: '=a' }, { ...second, text: '－b' }])

    expect(evaluateTransferVoucher(input, YEAR).errors).toEqual(
      expect.arrayContaining([
        { field: 'text', lineIndex: 0, error: 'leadingFormulaSymbol', symbol: '=' },
        { field: 'text', lineIndex: 1, error: 'leadingFormulaSymbol', symbol: '－' },
      ]),
    )
  })

  it('記号の摘要の伝票は、摘要をそのまま持つ入力途中の伝票になる', () => {
    const voucher = buildTransferVoucher(YEAR, inputWithSecondText('＋追加分'), META)

    expect(voucher.draft).toBe(true)
    expect(voucher.lines.map((voucherLine) => voucherLine.text)).toEqual(['1月分', '＋追加分'])
  })
})

describe('差額の自動入力', () => {
  it('反対側の合計との差額が、今いる欄にだけ印付きで入る', () => {
    const input = voucherInput('1/31', [line(side(COMMUNICATION, '8,000'), side(DEPOSIT, '', BANK_A)), line(side(UTILITIES, '12,000'), blankSide())])

    const filled = fillBalancingAmount(input, { lineIndex: 0, side: 'credit' })

    expect(filled).toEqual(
      voucherInput('1/31', [
        line(side(COMMUNICATION, '8,000'), { ...side(DEPOSIT, '20000', BANK_A), isAutoFilled: true }),
        line(side(UTILITIES, '12,000'), blankSide()),
      ]),
    )
    expect(evaluateTransferVoucher(filled, YEAR).canConfirm).toBe(true)
  })

  it('今いる側に入っている金額を引いた残りが入る（借方の2行目）', () => {
    const input = voucherInput('1/31', [line(side(COMMUNICATION, '8000'), side(CASH, '20000')), line(side(UTILITIES), blankSide())])

    const filled = fillBalancingAmount(input, { lineIndex: 1, side: 'debit' })

    expect(filled.lines[1].debit).toEqual({ ...side(UTILITIES, '12000'), isAutoFilled: true })
  })

  it.each<[string, TransferVoucherInput]>([
    ['差額が無い', voucherInput('1/31', [line(side(COMMUNICATION, '8000'), side(CASH, '8000')), line(blankSide(), side(CASH))])],
    ['今いる側が余っている', voucherInput('1/31', [line(side(COMMUNICATION, '5000'), side(CASH, '8000')), line(blankSide(), side(CASH))])],
    ['欄に金額が入っている', voucherInput('1/31', [line(side(COMMUNICATION, '8000'), blankSide()), line(blankSide(), side(CASH, '100'))])],
    ['欄に読めない金額が入っている', voucherInput('1/31', [line(side(COMMUNICATION, '8000'), blankSide()), line(blankSide(), side(CASH, '1a'))])],
    ['勘定科目を選んでいない', voucherInput('1/31', [line(side(COMMUNICATION, '8000'), blankSide()), blankLine()])],
    ['ほかの欄の金額が読めない', voucherInput('1/31', [line(side(COMMUNICATION, '8000'), side(CASH, '1a')), line(blankSide(), side(CASH))])],
    [
      '差額が金額の上限を超える',
      voucherInput('1/31', [line(side(COMMUNICATION, MAX_AMOUNT_INPUT), blankSide()), line(side(UTILITIES, '1'), side(CASH))]),
    ],
  ])('%sときは入れない', (_label, input) => {
    expect(fillBalancingAmount(input, { lineIndex: 1, side: 'credit' })).toEqual(input)
  })

  it('差額が金額の上限ちょうどなら入れる', () => {
    const input = voucherInput('1/31', [line(side(COMMUNICATION, MAX_AMOUNT_INPUT), side(CASH))])

    expect(fillBalancingAmount(input, { lineIndex: 0, side: 'credit' }).lines[0].credit.amountInput).toBe(MAX_AMOUNT_INPUT)
  })

  it('自動で入った金額は、あとで反対側が変わっても計算し直さない', () => {
    const filled = fillBalancingAmount(voucherInput('1/31', [line(side(COMMUNICATION, '8000'), side(CASH))]), { lineIndex: 0, side: 'credit' })
    const changed = { ...filled, lines: [{ ...filled.lines[0], debit: side(COMMUNICATION, '9000') }] }

    expect(fillBalancingAmount(changed, { lineIndex: 0, side: 'credit' })).toEqual(changed)
  })

  it('自動で入った印は、伝票の欄に残さない', () => {
    const filled = fillBalancingAmount(voucherInput('1/31', [line(side(COMMUNICATION, '8000'), side(CASH))]), { lineIndex: 0, side: 'credit' })

    expect(buildTransferVoucher(YEAR, filled, META).lines[0].credit).toEqual({
      accountId: CASH,
      accountName: '現金',
      subAccountId: null,
      subAccountName: null,
      amount: 8000,
    })
  })
})

describe('入力の行', () => {
  it.each([true, false])('新しい伝票は、空の行が1つで、決算整理かどうか（%s）を持つ', (isClosing) => {
    expect(emptyTransferVoucherInput(isClosing)).toEqual({ dateInput: '', isClosing, lines: [blankLine()] })
    expect(emptyTransferLineInput()).toEqual(blankLine())
  })

  it('最後の行に中身があれば、空の行を1つ足す', () => {
    const input = balancedInput()

    expect(withTrailingBlankLine(input)).toEqual({ ...input, lines: [...input.lines, blankLine()] })
  })

  it('最後の行が空なら、行を足さない', () => {
    const input = voucherInput('1/31', [...balancedInput().lines, blankLine()])

    expect(withTrailingBlankLine(input)).toEqual(input)
  })

  it('中身のある行が2つあれば、選んだ行を消せる', () => {
    const input = balancedInput()

    expect(removeTransferLine(input, 0)).toEqual({ ...input, lines: [input.lines[1]] })
  })

  it.each([
    ['行が1つだけ', [line(side(CASH, '100'), blankSide())]],
    ['中身のある行が1つで、最後が空の行', [line(side(CASH, '100'), blankSide()), blankLine()]],
  ])('%sの伝票では、中身のある行を消さない', (_label, lines) => {
    const input = voucherInput('1/31', lines)

    expect(removeTransferLine(input, 0)).toEqual(input)
  })

  // 消した直後に離れると訂正・削除の履歴に残るか（Issue 旧#30。残るときに画面が確認の窓を出す）
  // 保存してある伝票の2行（借方・貸方）
  const savedInput = (): TransferVoucherInput =>
    voucherInput('1/31', [savedLine(side(COMMUNICATION, '1000'), blankSide(), '架空の通信費'), savedLine(blankSide(), side(CASH, '1000'))])
  // 帳簿に入った伝票（番号と記帳日がある）
  const RECORDED_META = { ...META, no: 2, enteredAt: TIME }
  const SAVED_VOUCHER: Voucher = { ...buildTransferVoucher(YEAR, savedInput(), RECORDED_META), no: 2, enteredAt: TIME }

  it('帳簿に入った伝票で、保存してある中身のある行が消えるときは、残る', () => {
    expect(isRecordedTransferLineRemoval(YEAR, SAVED_VOUCHER, savedInput(), 1)).toBe(true)
  })

  it('帳簿に入った伝票でも、足しただけの行は、残らない（保存してある行が先にあっても）', () => {
    const added = savedInput()
    const input = { ...added, lines: [...added.lines, line(side(CASH, '500'), blankSide(), '架空の足した行')] }

    expect(isRecordedTransferLineRemoval(YEAR, SAVED_VOUCHER, input, 2)).toBe(false)
    expect(isRecordedTransferLineRemoval(YEAR, SAVED_VOUCHER, input, 0)).toBe(true)
  })

  it('保存してある行を消したあとに足した行は、位置がずれても残らない', () => {
    const removed = removeTransferLine(savedInput(), 0)
    const input = { ...removed, lines: [...removed.lines, line(side(CASH, '500'), blankSide(), '架空の足した行')] }

    expect(isRecordedTransferLineRemoval(YEAR, SAVED_VOUCHER, input, 1)).toBe(false)
    expect(isRecordedTransferLineRemoval(YEAR, SAVED_VOUCHER, input, 0)).toBe(true)
  })

  it.each([
    ['同じ書き方の金額', '1000'],
    ['桁区切りのある金額', '1,000'],
  ])('保存してある行と同じ中身の行（%s）を足してから元の行を消すときは、伝票が変わらないので残らない', (_label, amountInput) => {
    const saved = savedInput()
    const input = { ...saved, lines: [...saved.lines, line(blankSide(), side(CASH, amountInput))] }

    expect(isRecordedTransferLineRemoval(YEAR, SAVED_VOUCHER, input, 1)).toBe(false)
  })

  it('摘要の違う行を足してから保存してある行を消すときは、伝票が変わるので残る', () => {
    const saved = savedInput()
    const input = { ...saved, lines: [...saved.lines, line(blankSide(), side(CASH, '1000'), '架空の別の摘要')] }

    expect(isRecordedTransferLineRemoval(YEAR, SAVED_VOUCHER, input, 1)).toBe(true)
  })

  it('まだ保存していない新しい伝票と、帳簿に入る前の伝票（記帳日なし）の行は、残らない', () => {
    // 貸借が合わないまま保存した、入力途中の伝票（番号も記帳日も無い）
    const pendingInput = voucherInput('1/31', [savedLine(side(COMMUNICATION, '1000'), blankSide()), savedLine(blankSide(), side(CASH, '900'))])
    const pending = buildTransferVoucher(YEAR, pendingInput, META)
    if (!pending.draft) throw new Error('入力途中の伝票にならない')

    expect(isRecordedTransferLineRemoval(YEAR, null, savedInput(), 1)).toBe(false)
    expect(isRecordedTransferLineRemoval(YEAR, pending, pendingInput, 1)).toBe(false)
  })

  it('確定済みの年度の伝票の行は、残らない（直せないので、保存されない）', () => {
    expect(isRecordedTransferLineRemoval({ ...YEAR, status: 'closed' }, SAVED_VOUCHER, savedInput(), 1)).toBe(false)
  })

  it('行が1つだけで消えないときと、空の行を消すときは、帳簿に入った伝票でも残らない', () => {
    const single = voucherInput('1/31', [savedLine(side(CASH, '100'), blankSide()), blankLine()])
    const singleVoucher: Voucher = { ...buildTransferVoucher(YEAR, single, RECORDED_META), no: 2, enteredAt: TIME }
    const withBlank = voucherInput('1/31', [...savedInput().lines, savedLine(blankSide(), blankSide())])

    expect(isRecordedTransferLineRemoval(YEAR, singleVoucher, single, 0)).toBe(false)
    expect(isRecordedTransferLineRemoval(YEAR, SAVED_VOUCHER, withBlank, 2)).toBe(false)
  })

  it('同じ中身の行に置き換えて、入力が保存してある伝票と同じ中身になると、残った行も保存してある行になり、続けて消すと残る', () => {
    const saved = savedInput()
    const replaced = removeTransferLine({ ...saved, lines: [...saved.lines, line(blankSide(), side(CASH, '1000')), blankLine()] }, 1)

    const marked = withSavedLineMarks(YEAR, SAVED_VOUCHER, replaced)

    expect(marked.lines.map((item) => item.isSaved)).toEqual([true, true, false])
    expect(isRecordedTransferLineRemoval(YEAR, SAVED_VOUCHER, replaced, 1)).toBe(false)
    expect(isRecordedTransferLineRemoval(YEAR, SAVED_VOUCHER, marked, 1)).toBe(true)
  })

  it('入力が保存してある伝票と違う中身のときと、まだ保存していない新しい伝票では、行の印を変えない', () => {
    const saved = savedInput()
    const added = { ...saved, lines: [...saved.lines, line(side(CASH, '500'), blankSide(), '架空の足した行')] }

    expect(withSavedLineMarks(YEAR, SAVED_VOUCHER, added)).toBe(added)
    expect(withSavedLineMarks(YEAR, null, added)).toBe(added)
    expect(withSavedLineMarks(YEAR, SAVED_VOUCHER, saved)).toBe(saved)
  })

  describe('日付の無い決算整理の入力途中の伝票（帳簿に入ったあと入力途中に戻った伝票。入力から作り直すと日付が12月31日になる）', () => {
    const closingLines = () => [savedLine(side(COMMUNICATION, '1000'), blankSide(), '架空の通信費'), savedLine(blankSide(), side(CASH, '900'))]
    const built = buildTransferVoucher(YEAR, closingInput('', closingLines()), RECORDED_META)
    if (!built.draft) throw new Error('入力途中の伝票にならない')
    const closingVoucher: Voucher = { ...built, date: null }
    const shown = transferInputFromVoucher(closingVoucher)

    it('同じ中身の行を足してから元の行を消すときは、出したときの入力と同じになるので残らない', () => {
      const input = { ...shown, lines: [...shown.lines, line(blankSide(), side(CASH, '900'))] }

      expect(isRecordedTransferLineRemoval(YEAR, closingVoucher, input, 1)).toBe(false)
    })

    it('保存してある行を消すだけのときは、残る', () => {
      expect(isRecordedTransferLineRemoval(YEAR, closingVoucher, shown, 1)).toBe(true)
    })
  })

  it('欄の止まり方に渡す情報は、行ごと・側ごとの科目と補助科目の有無になる', () => {
    const input = voucherInput('1/31', [line(side(COMMUNICATION), side(DEPOSIT)), blankLine()])

    expect(transferLinesForTab(YEAR, input)).toEqual([
      { debit: { side: 'debit', hasSubAccounts: false }, credit: { side: 'debit', hasSubAccounts: true } },
      { debit: null, credit: null },
    ])
  })
})

// 2つの入力の中身が同じか（まだ保存していない変更があるかを見るのに使う）。
describe('入力が同じか', () => {
  it('同じ中身なら同じ。差額が自動で入った印と、空の行の有無は比べない', () => {
    const input = balancedInput()
    const [first, second] = input.lines
    const marked = { ...first, credit: { ...first.credit, isAutoFilled: true } }

    expect(isSameTransferInput(input, balancedInput())).toBe(true)
    expect(isSameTransferInput(input, { ...input, lines: [marked, blankLine(), second, blankLine()] })).toBe(true)
  })

  it.each<[string, (input: TransferVoucherInput) => TransferVoucherInput]>([
    ['日付', (input) => ({ ...input, dateInput: '2/1' })],
    ['決算整理', (input) => ({ ...input, isClosing: true })],
    ['摘要', (input) => ({ ...input, lines: [{ ...input.lines[0], text: '2月分' }, input.lines[1]] })],
    ['勘定科目', (input) => ({ ...input, lines: [{ ...input.lines[0], debit: side(UTILITIES, '8,000') }, input.lines[1]] })],
    ['補助科目', (input) => ({ ...input, lines: [{ ...input.lines[0], credit: side(DEPOSIT, '20,000') }, input.lines[1]] })],
    ['金額の文字（同じ金額でも、入れた文字が違えば違う）', (input) => ({ ...input, lines: [{ ...input.lines[0], debit: side(COMMUNICATION, '8000') }, input.lines[1]] })],
    ['行の数', (input) => ({ ...input, lines: [input.lines[0]] })],
    ['行の順', (input) => ({ ...input, lines: [input.lines[1], input.lines[0]] })],
  ])('%sが違えば、違う', (_label, change) => {
    expect(isSameTransferInput(balancedInput(), change(balancedInput()))).toBe(false)
  })

  it('空の伝票どうしは同じ', () => {
    expect(isSameTransferInput(emptyTransferVoucherInput(false), voucherInput('', []))).toBe(true)
  })
})

// Issue 旧#72 の4。日付のほかの欄を全部空にした伝票は、保存せずに消す。
describe('日付のほかの欄に何も入れていないか', () => {
  it('行が無いか、空の行だけなら真', () => {
    expect(hasOnlyTransferDate(voucherInput('0131', []))).toBe(true)
    expect(hasOnlyTransferDate(voucherInput('0131', [blankLine(), blankLine()]))).toBe(true)
  })

  it.each<[string, TransferVoucherInput]>([
    ['借方の科目', voucherInput('0131', [line(side(COMMUNICATION), blankSide())])],
    ['貸方の金額', voucherInput('0131', [line(blankSide(), side(null, '100'))])],
    ['摘要', voucherInput('0131', [line(blankSide(), blankSide(), '架空の取引')])],
    ['2行目の科目', voucherInput('0131', [blankLine(), line(blankSide(), side(CASH))])],
  ])('%sが入っていれば偽', (_label, input) => {
    expect(hasOnlyTransferDate(input)).toBe(false)
  })

  it('空白だけの摘要と金額は、入れていないものとする', () => {
    expect(hasOnlyTransferDate(voucherInput('0131', [line(side(null, ' '), blankSide(), '　')]))).toBe(true)
  })

  it('科目も金額も無いまま保存された側の印は、欄に見える値ではないので数えない', () => {
    const input = voucherInput('0131', [savedLine({ ...blankSide(), isSavedBlank: true }, blankSide())])

    expect(hasOnlyTransferDate(input)).toBe(true)
  })
})
