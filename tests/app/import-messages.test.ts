import { describe, expect, it } from 'vitest'
import { buildImportedBook } from '@core/closing'
import type { ImportBookReport, ImportStop } from '@core/closing'
import { createOfficeFile } from '@core/io'
import { comparedSourceLabel, importCheckRows, importRejectionMessage, trialBalanceMatchedText } from '../../src/components/importMessages'
import type { ImportCheckRow } from '../../src/components/importMessages'
import { IMPORT_AT, IMPORT_YEAR, createImportYear, importContext, importedJournal, vouchersTotaling } from '../fixtures/importBook'

// 「データの取り込み」の画面の「中身を確かめる」の表の行の文（Issue 旧#59 の人の回答）。
// 判定（buildImportedBook の報告）は tests/closing-import-book.test.ts で見る。ここでは、報告を行の文にする所だけを見る。

// .tien を、止める理由なく最後まで確かめた報告（件数は架空のもの）
function report(change: Partial<ImportBookReport> = {}): ImportBookReport {
  return {
    counts: { vouchers: 12, skippedVouchers: { nonPositiveNo: 0, zeroAmounts: 0 }, movedClosings: 0, accounts: 10, subAccounts: 3, descriptions: 3, openings: 6, assets: 1 },
    stops: [],
    assets: { notRegistered: [], isAllMatched: true },
    descriptions: { added: 3, skipped: 0 },
    subAccounts: { added: 3, skipped: 0 },
    comparison: 'matched',
    ...change,
  }
}

function rowOf(rows: readonly ImportCheckRow[], key: string): ImportCheckRow {
  const found = rows.find((row) => row.key === key)
  if (found === undefined) throw new Error(`行 ${key} が無い`)
  return found
}

describe('取り込みを止める理由の文', () => {
  it.each<[string, ImportStop, string, string]>([
    ['伝票のある年度', { kind: 'hasVouchers' }, 'vouchers', '伝票のある年度には取り込めません。新しい帳簿を作って取り込んでください。'],
    ['資産のある年度', { kind: 'yearHasAssets' }, 'assets', '資産のある年度には、資産を取り込めません。新しい帳簿を作って取り込んでください。'],
    ['開始残高を前の年に合わせている年度', { kind: 'openingFollowsPreviousYear' }, 'openings', '開始残高を前の年に合わせている年度には、開始残高を取り込めません。新しい帳簿を作って取り込んでください。'],
  ])('%sは、その行に「確認」の札と、決まった文を出す', (_label, stop, key, text) => {
    const row = rowOf(importCheckRows('tien', report({ stops: [stop], comparison: 'notCompared' })), key)

    expect(row.status).toBe('check')
    expect(row.texts).toEqual([text])
  })
})

describe('「補助科目」の行', () => {
  it('作らない補助科目が無いときは、✓「そのまま取り込みます」を出す', () => {
    const row = rowOf(importCheckRows('tien', report()), 'subAccounts')

    expect(row).toEqual({ key: 'subAccounts', name: '補助科目', count: 3, status: 'ok', texts: ['そのまま取り込みます'] })
  })

  it('作らない補助科目があるときは、摘要の行と同じ書き方で、取り込む数と作らない数を出す。取り込みは止めない', () => {
    const row = rowOf(importCheckRows('tien', report({ counts: { ...report().counts, subAccounts: 5 }, subAccounts: { added: 3, skipped: 2 } })), 'subAccounts')

    expect([row.key, row.name, row.count, row.status]).toEqual(['subAccounts', '補助科目', 5, 'ok'])
    // 文は人の回答（ce058ab6）で決まったもの。摘要の行の「登録できない文字なので取り込みません」と書き方をそろえる
    expect(row.texts).toEqual(['3件を取り込みます（2件は、同じ名前の補助科目があるか、登録できないので取り込みません）'])
  })

  it('当て先が決まっておらず、補助科目まで確かめなかったときは、印も文も出さない', () => {
    const row = rowOf(
      importCheckRows('tien', report({ stops: [{ kind: 'undecidedAccount', name: '店主積立' }], assets: null, descriptions: null, subAccounts: null, comparison: 'notCompared' })),
      'subAccounts',
    )

    expect([row.status, row.texts]).toEqual(['none', []])
  })
})

// ほかの会計ソフトの仕訳の CSV（旧#60）には、元の帳簿の試算表が無い。比べる相手は CSV の仕訳の合計なので、「元の帳簿と一致します」とは出さない
describe('仕訳の CSV の「中身を確かめる」の表', () => {
  const csvReport = (): ImportBookReport =>
    report({ counts: { vouchers: 4, skippedVouchers: { nonPositiveNo: 0, zeroAmounts: 0 }, movedClosings: 0, accounts: 5, subAccounts: 1, descriptions: null, openings: null, assets: null }, assets: null, descriptions: null })

  it.each(['yayoi', 'moneyforward', 'csv'] as const)('%s: どの行の文にも「元の帳簿」と出さず、開始残高・資産管理台帳・摘要の行は出さない', (format) => {
    const rows = importCheckRows(format, csvReport())

    for (const row of rows) {
      for (const text of row.texts) expect(text).not.toContain('元の帳簿')
    }
    expect(rows.map((row) => row.key)).not.toEqual(expect.arrayContaining(['openings']))
    expect(rows.map((row) => row.key)).not.toEqual(expect.arrayContaining(['assets']))
    expect(rows.map((row) => row.key)).not.toEqual(expect.arrayContaining(['descriptions']))
    expect(rowOf(rows, 'vouchers').count).toBe(4)
  })
})

describe('仕訳の CSV の、年度の外の日付', () => {
  it.each(['yayoi', 'moneyforward', 'csv'] as const)('%s: 位置はファイルの行番号なので「行目」で並べる', (format) => {
    const stopped = report({
      counts: { vouchers: 4, skippedVouchers: { nonPositiveNo: 0, zeroAmounts: 0 }, movedClosings: 0, accounts: 5, subAccounts: 0, descriptions: null, openings: null, assets: null },
      stops: [{ kind: 'datesOutsideYear', lines: [2, 5] }],
      assets: null,
      descriptions: null,
      comparison: 'notCompared',
    })

    const row = rowOf(importCheckRows(format, stopped), 'vouchers')

    expect(row.status).toBe('check')
    expect(row.texts.join('')).toContain('2行目・5行目')
  })
})

describe('仕訳の CSV の、読み取りで断られたときの文', () => {
  it('行で決まる理由は行番号を出し、.tien の案内（書き出したテキストを使う）は付けない', () => {
    expect(importRejectionMessage('csv', { kind: 'invalidLine', line: 2, message: '' })).toBe('このファイルは取り込めません。2行目が、読める形ではありません。')
    expect(importRejectionMessage('csv', { kind: 'unbalanced', line: 4, message: '' })).toBe('このファイルは取り込めません。4行目から始まる伝票の、借方と貸方の合計が合いません。')
  })

  it('決算の欄と税額で断るときは、行番号と、どの欄の値かを出す', () => {
    expect(importRejectionMessage('csv', { kind: 'unsupportedClosing', line: 2, message: '' })).toBe('このファイルは取り込めません。2行目の決算の欄が、空欄でも「本決」でもありません。')
    expect(importRejectionMessage('csv', { kind: 'taxAmount', line: 3, message: '' })).toBe('このファイルは取り込めません。3行目の税額が、0でも空欄でもありません。')
  })

  it('文字コードで読めないときは、Shift_JIS だけの文にしない', () => {
    expect(importRejectionMessage('csv', { kind: 'invalidEncoding', line: null, message: '' })).toBe('このファイルは取り込めません。UTF-8 でも Shift_JIS でも読めない文字があります。')
  })

  it('書き出しテキストの文は変わらない', () => {
    expect(importRejectionMessage('text', { kind: 'invalidLine', line: 2, message: '' })).toBe('このファイルは取り込めません。2行目が、書き出したテキストの形ではありません。')
    expect(importRejectionMessage('text', { kind: 'invalidEncoding', line: null, message: '' })).toBe('このファイルは取り込めません。Shift_JIS の文字として読めません。')
  })
})

describe('仕訳の行の、伝票にしなかった仕訳と、日付の変わる決算整理の仕訳', () => {
  it.each([
    [0, 0, 0, '借方と貸方の合計が一致します'],
    [2, 0, 0, '借方と貸方の合計が一致します（金額が0円の行2件は取り込みません）'],
    [0, 1, 0, '借方と貸方の合計が一致します（伝票番号が0以下の仕訳1件は取り込みません）'],
    [2, 1, 0, '借方と貸方の合計が一致します（金額が0円の行2件と伝票番号が0以下の仕訳1件は取り込みません）'],
    [0, 0, 3, '借方と貸方の合計が一致します（決算整理の仕訳3件は12月31日の日付にします）'],
    [2, 0, 3, '借方と貸方の合計が一致します（金額が0円の行2件は取り込みません、決算整理の仕訳3件は12月31日の日付にします）'],
  ])('0円 %i件・番号が0以下 %i件・日付の変わる決算整理 %i件: 件数を出す', (zeroAmounts, nonPositiveNo, movedClosings, text) => {
    const row = rowOf(importCheckRows('tien', report({ counts: { ...report().counts, skippedVouchers: { nonPositiveNo, zeroAmounts }, movedClosings } })), 'vouchers')

    expect(row).toMatchObject({ status: 'ok', texts: [text] })
  })
})

describe('試算表の合計の、比べる相手の言い方', () => {
  it('.tien は元の帳簿、開始残高の無い書き出しテキストと仕訳の CSV は読み取った仕訳', () => {
    expect([trialBalanceMatchedText(true), trialBalanceMatchedText(false)]).toEqual(['元の帳簿と一致します', '読み取った仕訳の合計と一致します'])
    expect((['tien', 'text', 'yayoi', 'moneyforward', 'csv'] as const).map(comparedSourceLabel)).toEqual(['元の帳簿', '読み取った仕訳', '読み取った仕訳', '読み取った仕訳', '読み取った仕訳'])
  })

  it('仕訳の CSV の試算表が合わないときは、「試算表の合計」の行に「読み取った仕訳の合計と違います」と出す', () => {
    const stopped = report({ stops: [{ kind: 'trialBalanceMismatch', diffs: [] }], comparison: 'mismatched' })

    expect(rowOf(importCheckRows('yayoi', stopped), 'comparison').texts).toEqual(['読み取った仕訳の合計と違います'])
    expect(rowOf(importCheckRows('text', stopped), 'comparison').texts).toEqual(['読み取った仕訳の合計と違います'])
    expect(rowOf(importCheckRows('tien', stopped), 'comparison').texts).toEqual(['元の帳簿と違います'])
  })
})

// 伝票をまたいだ合計が、正しく計算できる範囲（Number.MAX_SAFE_INTEGER）を超えると、試算表が合うかを確かめられない
describe('試算表の合計が、計算できる範囲を超えるとき', () => {
  it('一致とも違うとも出さず、ファイルを返さずに止め、「試算表の合計」の行に「確認」の札と、範囲を超えた理由を出す', () => {
    const office = createOfficeFile({ year: IMPORT_YEAR, name: '架空商店', deviceId: 'd_1a2b3c4d5e6f', now: IMPORT_AT, random: () => 0.5 })
    const unused = (): string => {
      throw new Error('新しい ID は要らないはず')
    }
    const journal = importedJournal(vouchersTotaling(Number.MAX_SAFE_INTEGER, [['消耗品費', '現金']], 1))

    const result = buildImportedBook({ office, year: createImportYear() }, { type: 'csv', format: 'yayoi', journal }, new Map(), {
      at: IMPORT_AT,
      newVoucherId: importContext().newVoucherId,
      newAccountId: unused,
      newAssetId: unused,
      newDescriptionId: unused,
    })

    expect(result.ok).toBe(false)
    // 精度を失った差額の表を出さない
    expect(result.report.stops.map((stop) => stop.kind)).not.toContain('trialBalanceMismatch')
    const row = rowOf(importCheckRows('yayoi', result.report), 'comparison')
    expect(row.status).toBe('check')
    expect(row.texts).toHaveLength(1)
    expect(row.texts[0]).toContain('範囲')
  })
})
