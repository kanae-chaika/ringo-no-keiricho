import { describe, expect, it } from 'vitest'
import { parseAmountInput, parseOpeningInput } from '@core/input'
import { MAX_AMOUNT } from '@core/io'

// 金額の入力の解釈。金額は整数（円）で、伝票の行の金額は1以上、上限は MAX_AMOUNT（保存形式.md 2章・4.3）。

describe('金額の入力', () => {
  it('数字を金額として読む', () => {
    expect(parseAmountInput('1280')).toEqual({ isValid: true, amount: 1280 })
  })

  it('カンマ区切りと全角の数字も読む', () => {
    expect(parseAmountInput('1,280')).toEqual({ isValid: true, amount: 1280 })
    expect(parseAmountInput('１２８０')).toEqual({ isValid: true, amount: 1280 })
  })

  it('空（空白だけを含む）は、入っていない扱い', () => {
    expect(parseAmountInput('')).toEqual({ isValid: false, error: 'empty' })
    expect(parseAmountInput('  ')).toEqual({ isValid: false, error: 'empty' })
  })

  it.each(['abc', '12a', '1.5', '-100'])('数字でない入力（%s）は読まない', (input) => {
    expect(parseAmountInput(input).isValid).toBe(false)
  })

  it('1から上限までを受け付け、0と上限より大きい数は受け付けない', () => {
    expect(parseAmountInput('1')).toEqual({ isValid: true, amount: 1 })
    expect(parseAmountInput(String(MAX_AMOUNT))).toEqual({ isValid: true, amount: MAX_AMOUNT })
    expect(parseAmountInput('0').isValid).toBe(false)
    expect(parseAmountInput(String(MAX_AMOUNT + 1)).isValid).toBe(false)
  })
})

// 開始残高の入力。0とマイナスも受け付ける（保存形式.md 4.2「元入金などはマイナスになりうる」）。上限は MAX_AMOUNT（2章）。

describe('開始残高の入力', () => {
  it('空（空白だけを含む）は0円', () => {
    expect(parseOpeningInput('')).toEqual({ isValid: true, amount: 0 })
    expect(parseOpeningInput('  ')).toEqual({ isValid: true, amount: 0 })
  })

  it('0と、カンマ区切り・全角の数字を読む', () => {
    expect(parseOpeningInput('0')).toEqual({ isValid: true, amount: 0 })
    expect(parseOpeningInput('1,250,000')).toEqual({ isValid: true, amount: 1250000 })
    expect(parseOpeningInput('３５０００')).toEqual({ isValid: true, amount: 35000 })
  })

  it('頭の「-」（全角の「－」も）でマイナスを読む。「-0」は0にする', () => {
    expect(parseOpeningInput('-5000')).toEqual({ isValid: true, amount: -5000 })
    expect(parseOpeningInput('－５，０００')).toEqual({ isValid: true, amount: -5000 })
    const minusZero = parseOpeningInput('-0')
    expect(minusZero.isValid && Object.is(minusZero.amount, 0)).toBe(true)
  })

  it('日本語入力で入る「ー」と「−」（U+2212）も、頭にあればマイナスとして読む', () => {
    expect(parseOpeningInput('ー５０００')).toEqual({ isValid: true, amount: -5000 })
    expect(parseOpeningInput('−5,000')).toEqual({ isValid: true, amount: -5000 })
  })

  it.each(['abc', '12a', '1.5', '--100', '-ー100', '1ー2', '100-', '1,00'])('数字でない入力（%s）は読まない', (input) => {
    expect(parseOpeningInput(input)).toEqual({ isValid: false, error: 'invalidFormat' })
  })

  it('上限までを、プラスとマイナスの両方で受け付け、それを超える数は受け付けない', () => {
    expect(parseOpeningInput(String(MAX_AMOUNT))).toEqual({ isValid: true, amount: MAX_AMOUNT })
    expect(parseOpeningInput(String(-MAX_AMOUNT))).toEqual({ isValid: true, amount: -MAX_AMOUNT })
    expect(parseOpeningInput(String(MAX_AMOUNT + 1))).toEqual({ isValid: false, error: 'outOfRange' })
    expect(parseOpeningInput(String(-MAX_AMOUNT - 1))).toEqual({ isValid: false, error: 'outOfRange' })
  })
})
