import { describe, expect, it } from 'vitest'
import { MAX_AMOUNT, validateOfficeFile, validateYearFile } from '@core/io'
import { SUB_ACCOUNT, broken, createSampleOffice, createSampleYear } from './fixtures/sampleBook'
import { at, kindsAndPaths } from './fixtures/issues'
import type { IssueAt } from './fixtures/issues'

// 保存形式.md 2章〜4章と、勘定科目の初期データ.md 7章の決まり。
// 壊した見本は見本の写しの1か所（または対になる数か所）だけを変えて作る。

// 科目の並び（createInitialAccounts の並び順）での位置
const ORDINARY_DEPOSIT = 3 // k_004
const UNPAID = 47 // k_048
const COMMUNICATION = 82 // k_083（通信費。損益の科目）

function officeIssues(edit: (draft: any) => void): IssueAt[] {
  return kindsAndPaths(validateOfficeFile(broken(createSampleOffice(), edit)))
}

function yearIssues(edit: (draft: any) => void): IssueAt[] {
  return kindsAndPaths(validateYearFile(broken(createSampleYear(), edit)))
}

describe('年度の一覧', () => {
  it.each([
    { label: '配列ではない', years: null },
    { label: '年が整数ではない', years: [{ year: 2026.5, folder: '.' }] },
    { label: '絶対パス', years: [{ year: 2026, folder: '/帳簿' }] },
    { label: '空の場所', years: [{ year: 2026, folder: '' }] },
    { label: '場所がない', years: [{ year: 2026 }] },
    { label: '場所が文字列ではない', years: [{ year: 2026, folder: 1 }] },
    { label: '同じ年に別の場所がある', years: [{ year: 2026, folder: '.' }, { year: 2026, folder: '../別.keiricho' }] },
  ])('$label 一覧を断る', ({ years }) => {
    expect(validateOfficeFile({ ...createSampleOffice(), years })).not.toEqual([])
  })
})

describe('見本', () => {
  it('事業所の見本は失敗が0件', () => {
    expect(validateOfficeFile(createSampleOffice())).toEqual([])
  })

  it('年度の見本は失敗が0件', () => {
    expect(validateYearFile(createSampleYear())).toEqual([])
  })

  it('MAX_AMOUNT は文書の入力できる上限', () => {
    expect(MAX_AMOUNT).toBe(99_999_999_999)
  })
})

describe('どのファイルにもある項目', () => {
  it('必要なキーが無いと missingKey', () => {
    expect(officeIssues((d) => delete d.name)).toEqual([at('missingKey', 'name')])
    expect(yearIssues((d) => delete d.officeId)).toEqual([at('missingKey', 'officeId')])
  })

  it('revision が整数でないと wrongType', () => {
    expect(officeIssues((d) => (d.revision = '12'))).toEqual([at('wrongType', 'revision')])
    expect(yearIssues((d) => (d.revision = 1.5))).toEqual([at('wrongType', 'revision')])
  })

  it('savedBy が文字列でないと wrongType', () => {
    expect(officeIssues((d) => (d.savedBy = null))).toEqual([at('wrongType', 'savedBy')])
  })

  it.each([
    ['日付だけ', '2024-12-10'],
    ['区切りが空白', '2024-12-10 09:30:00+09:00'],
    ['時差が無い', '2024-12-10T09:30:00'],
    ['無い日付', '2024-02-30T09:30:00+09:00'],
    ['無い時刻', '2024-12-10T24:00:00+09:00'],
  ])('savedAt が日時の形でない（%s）と invalidDateTime', (_, savedAt) => {
    expect(officeIssues((d) => (d.savedAt = savedAt))).toEqual([at('invalidDateTime', 'savedAt')])
  })

  it('配列のはずの項目が配列でないと wrongType', () => {
    expect(officeIssues((d) => (d.accounts = {}))).toEqual([at('wrongType', 'accounts')])
  })
})

describe('科目', () => {
  it('category・total・role が core/model のキーでないと invalidValue', () => {
    expect(officeIssues((d) => (d.accounts[0].category = 'unknown'))).toEqual([at('invalidValue', 'accounts[0].category')])
    expect(officeIssues((d) => (d.accounts[0].total = 'unknown'))).toEqual([at('invalidValue', 'accounts[0].total')])
    expect(officeIssues((d) => (d.accounts[0].role = 'unknown'))).toEqual([at('invalidValue', 'accounts[0].role')])
  })

  it('貸借対照表の科目に確定申告の欄があると、理由の文は「貸借対照表の科目は確定申告の欄を持ちません」', () => {
    const issues = validateOfficeFile(broken(createSampleOffice(), (d) => (d.accounts[ORDINARY_DEPOSIT].formLine = 'misc')))

    expect(issues).toHaveLength(1)
    expect(issues[0].path).toBe(`accounts[${ORDINARY_DEPOSIT}].formLine`)
    expect(issues[0].message).toContain('貸借対照表の科目は確定申告の欄を持ちません')
    expect(issues[0].message).not.toContain('決算書の欄')
  })

  it('role は null でもよい（見本の多くの科目が null）、役割のキーでもよい', () => {
    expect(officeIssues((d) => (d.accounts[0].role = 'capital'))).toEqual([])
  })

  it('side が debit / credit でないと invalidValue', () => {
    expect(officeIssues((d) => (d.accounts[0].side = 'left'))).toEqual([at('invalidValue', 'accounts[0].side')])
  })

  it('visible が真偽でないと wrongType', () => {
    expect(officeIssues((d) => (d.accounts[0].visible = 'yes'))).toEqual([at('wrongType', 'accounts[0].visible')])
  })

  it('補助科目の必要なキーが無いと missingKey', () => {
    expect(officeIssues((d) => delete d.accounts[ORDINARY_DEPOSIT].subAccounts[1].kana)).toEqual([
      at('missingKey', `accounts[${ORDINARY_DEPOSIT}].subAccounts[1].kana`),
    ])
  })

  it('科目の ID が重なると、あとに出た方が duplicateId', () => {
    expect(officeIssues((d) => (d.accounts[5].id = d.accounts[2].id))).toEqual([at('duplicateId', 'accounts[5].id')])
  })

  it('補助科目の ID が、別の科目の補助科目と重なると duplicateId', () => {
    expect(officeIssues((d) => (d.accounts[UNPAID].subAccounts[0].id = SUB_ACCOUNT.bankB))).toEqual(
      expect.arrayContaining([at('duplicateId', `accounts[${UNPAID}].subAccounts[0].id`)]),
    )
  })

  it('科目の名前が重なると、あとに出た方が duplicateName', () => {
    expect(officeIssues((d) => (d.accounts[5].name = d.accounts[2].name))).toEqual([at('duplicateName', 'accounts[5].name')])
  })

  it('同じ科目の中で補助科目の名前が重なると duplicateName', () => {
    expect(officeIssues((d) => (d.accounts[ORDINARY_DEPOSIT].subAccounts[1].name = 'A銀行'))).toEqual([
      at('duplicateName', `accounts[${ORDINARY_DEPOSIT}].subAccounts[1].name`),
    ])
  })

  it('別の科目の補助科目と名前が同じでもよい', () => {
    expect(officeIssues((d) => (d.accounts[UNPAID].subAccounts[0].name = 'A銀行'))).toEqual([])
  })

  it('名前は30文字まで。31文字は nameTooLong', () => {
    expect(officeIssues((d) => (d.accounts[0].name = 'あ'.repeat(30)))).toEqual([])
    expect(officeIssues((d) => (d.accounts[0].name = 'あ'.repeat(31)))).toEqual([at('nameTooLong', 'accounts[0].name')])
    expect(officeIssues((d) => (d.accounts[ORDINARY_DEPOSIT].subAccounts[0].name = 'い'.repeat(30)))).toEqual([])
    expect(officeIssues((d) => (d.accounts[ORDINARY_DEPOSIT].subAccounts[0].name = 'い'.repeat(31)))).toEqual([
      at('nameTooLong', `accounts[${ORDINARY_DEPOSIT}].subAccounts[0].name`),
    ])
  })

  it('年度の科目の opening が整数でないと wrongType（科目と補助科目）', () => {
    expect(yearIssues((d) => (d.accounts[ORDINARY_DEPOSIT].opening = 1.5))).toEqual([
      at('wrongType', `accounts[${ORDINARY_DEPOSIT}].opening`),
    ])
    expect(yearIssues((d) => delete d.accounts[ORDINARY_DEPOSIT].subAccounts[0].opening)).toEqual([
      at('missingKey', `accounts[${ORDINARY_DEPOSIT}].subAccounts[0].opening`),
    ])
  })

  it('損益の科目の opening が 0 でないと nonZeroOpening（科目と補助科目）', () => {
    expect(yearIssues((d) => (d.accounts[COMMUNICATION].opening = 50000))).toEqual([
      at('nonZeroOpening', `accounts[${COMMUNICATION}].opening`),
    ])
    expect(yearIssues((d) => (d.accounts[COMMUNICATION].subAccounts[0].opening = -1))).toEqual([
      at('nonZeroOpening', `accounts[${COMMUNICATION}].subAccounts[0].opening`),
    ])
  })

  it('貸借対照表の科目の opening は 0 でなくてよい', () => {
    expect(yearIssues((d) => (d.accounts[ORDINARY_DEPOSIT].opening = 123456))).toEqual([])
  })
})

describe('摘要', () => {
  it('text が無いと missingKey', () => {
    expect(officeIssues((d) => delete d.descriptions[0].text)).toEqual([at('missingKey', 'descriptions[0].text')])
  })
})

describe('ブックマーク', () => {
  it('金額は null でも、上限ちょうどでもよい', () => {
    expect(officeIssues((d) => (d.bookmarks[0].lines[0].debit.amount = null))).toEqual([])
    expect(officeIssues((d) => (d.bookmarks[0].lines[0].debit.amount = MAX_AMOUNT))).toEqual([])
  })

  it('金額が上限を1超えると outOfRange', () => {
    expect(officeIssues((d) => (d.bookmarks[0].lines[0].debit.amount = MAX_AMOUNT + 1))).toEqual([
      at('outOfRange', 'bookmarks[0].lines[0].debit.amount'),
    ])
  })

  it('金額が小数だと wrongType', () => {
    expect(officeIssues((d) => (d.bookmarks[0].lines[0].debit.amount = 100.5))).toEqual([
      at('wrongType', 'bookmarks[0].lines[0].debit.amount'),
    ])
  })

  it('科目の一覧に無い accountId は unknownAccount', () => {
    expect(officeIssues((d) => (d.bookmarks[0].lines[0].debit.accountId = 'k_999'))).toEqual([
      at('unknownAccount', 'bookmarks[0].lines[0].debit.accountId'),
    ])
  })

  it('その科目の補助科目でない subAccountId は unknownSubAccount', () => {
    expect(officeIssues((d) => (d.bookmarks[0].lines[0].debit.subAccountId = SUB_ACCOUNT.bankA))).toEqual([
      at('unknownSubAccount', 'bookmarks[0].lines[0].debit.subAccountId'),
    ])
  })
})

describe('カード', () => {
  it('payFrom.type が book / private でないと invalidValue', () => {
    expect(officeIssues((d) => (d.cards[0].payFrom.type = 'bank'))).toEqual(
      expect.arrayContaining([at('invalidValue', 'cards[0].payFrom.type')]),
    )
  })

  it.each([
    ['closingDay', 0, 'outOfRange'],
    ['closingDay', 32, 'outOfRange'],
    ['payDay', 0, 'outOfRange'],
    ['payDay', 32, 'outOfRange'],
    ['payMonthOffset', 3, 'invalidValue'],
    ['payMonthOffset', -1, 'invalidValue'],
    ['holidayRule', 'later', 'invalidValue'],
  ] as const)('book のカードで %s が %s なら %s', (key, value, kind) => {
    expect(officeIssues((d) => (d.cards[0][key] = value))).toEqual([at(kind, `cards[0].${key}`)])
  })

  it.each([
    ['closingDay', 1],
    ['closingDay', 31],
    ['payDay', 1],
    ['payDay', 31],
    ['payMonthOffset', 0],
    ['payMonthOffset', 2],
    ['holidayRule', 'prev'],
  ] as const)('book のカードで %s が %s なら失敗しない', (key, value) => {
    expect(officeIssues((d) => (d.cards[0][key] = value))).toEqual([])
  })

  it('book のカードで締め日が null だと wrongType', () => {
    expect(officeIssues((d) => (d.cards[0].closingDay = null))).toEqual([at('wrongType', 'cards[0].closingDay')])
  })

  it('book のカードの payFrom.accountId が null だと wrongType（引き落とし口座は必須）', () => {
    expect(officeIssues((d) => (d.cards[0].payFrom.accountId = null))).toEqual([at('wrongType', 'cards[0].payFrom.accountId')])
  })

  it('book のカードの payFrom.accountId・subAccountId がどちらも null でも、accountId の wrongType になる', () => {
    expect(
      officeIssues((d) => {
        d.cards[0].payFrom.accountId = null
        d.cards[0].payFrom.subAccountId = null
      }),
    ).toEqual([at('wrongType', 'cards[0].payFrom.accountId')])
  })

  it('book のカードの payFrom.subAccountId は null でもよい（補助科目のない口座）', () => {
    expect(officeIssues((d) => (d.cards[0].payFrom.subAccountId = null))).toEqual([])
  })

  it('book のカードの引き落とし口座が科目の一覧に無いと unknownAccount', () => {
    expect(officeIssues((d) => (d.cards[0].payFrom.accountId = 'k_999'))).toEqual([
      at('unknownAccount', 'cards[0].payFrom.accountId'),
    ])
  })

  it('book のカードの unpaidSubAccountId がどの科目の補助科目にも無いと unknownSubAccount', () => {
    expect(officeIssues((d) => (d.cards[0].unpaidSubAccountId = 's_000000000000'))).toEqual([
      at('unknownSubAccount', 'cards[0].unpaidSubAccountId'),
    ])
  })

  it('book のカードの unpaidSubAccountId が未払金でない科目の補助科目だと notUnpaidSubAccount', () => {
    expect(officeIssues((d) => (d.cards[0].unpaidSubAccountId = SUB_ACCOUNT.bankA))).toEqual([
      at('notUnpaidSubAccount', 'cards[0].unpaidSubAccountId'),
    ])
  })

  it.each([
    ['unpaidSubAccountId', SUB_ACCOUNT.cardA],
    ['closingDay', 25],
    ['payMonthOffset', 1],
    ['payDay', 10],
    ['holidayRule', 'next'],
  ] as const)('private のカードで %s が null でないと mustBeNull', (key, value) => {
    expect(officeIssues((d) => (d.cards[1][key] = value))).toEqual([at('mustBeNull', `cards[1].${key}`)])
  })
})

describe('按分の割合・資産の事業割合', () => {
  it('0 と 100 はよい', () => {
    expect(officeIssues((d) => (d.allocations[0].businessPercent = 0))).toEqual([])
    expect(officeIssues((d) => (d.allocations[0].businessPercent = 100))).toEqual([])
    expect(yearIssues((d) => (d.assets[0].businessPercent = 100))).toEqual([])
  })

  it('-1 と 101 は outOfRange', () => {
    expect(officeIssues((d) => (d.allocations[0].businessPercent = -1))).toEqual([at('outOfRange', 'allocations[0].businessPercent')])
    expect(officeIssues((d) => (d.allocations[0].businessPercent = 101))).toEqual([at('outOfRange', 'allocations[0].businessPercent')])
    expect(yearIssues((d) => (d.allocations[1].businessPercent = 101))).toEqual([at('outOfRange', 'allocations[1].businessPercent')])
    expect(yearIssues((d) => (d.assets[0].businessPercent = 101))).toEqual([at('outOfRange', 'assets[0].businessPercent')])
  })

  it('小数は wrongType', () => {
    expect(officeIssues((d) => (d.allocations[0].businessPercent = 30.5))).toEqual([at('wrongType', 'allocations[0].businessPercent')])
  })

  it('按分の割合の科目・補助科目が一覧に無いと unknownAccount・unknownSubAccount', () => {
    expect(officeIssues((d) => (d.allocations[0].accountId = 'k_999'))).toEqual([at('unknownAccount', 'allocations[0].accountId')])
    expect(yearIssues((d) => (d.allocations[1].subAccountId = SUB_ACCOUNT.bankA))).toEqual([
      at('unknownSubAccount', 'allocations[1].subAccountId'),
    ])
  })

// 資産管理台帳が書く資産（Issue 旧#58、保存形式.md 4.6）。償却方法は定額法だけ。耐用年数は、国税庁の定額法の償却率の表にある2〜50年
// （https://www.nta.go.jp/taxes/shiraberu/shinkoku/tebiki/2025/pdf/037.pdf の5ページ）
describe('資産の償却方法と耐用年数', () => {
  it('償却方法が straightLine でなければ invalidValue', () => {
    expect(yearIssues((d) => (d.assets[0].method = 'decliningBalance'))).toEqual([at('invalidValue', 'assets[0].method')])
    expect(yearIssues((d) => (d.assets[0].method = ''))).toEqual([at('invalidValue', 'assets[0].method')])
  })

  it('耐用年数の2年と50年はよい', () => {
    expect(yearIssues((d) => (d.assets[0].usefulLife = 2))).toEqual([])
    expect(yearIssues((d) => (d.assets[0].usefulLife = 50))).toEqual([])
  })

  it('耐用年数の1年と51年は outOfRange', () => {
    expect(yearIssues((d) => (d.assets[0].usefulLife = 1))).toEqual([at('outOfRange', 'assets[0].usefulLife')])
    expect(yearIssues((d) => (d.assets[0].usefulLife = 51))).toEqual([at('outOfRange', 'assets[0].usefulLife')])
  })
})
})

describe('年度の項目', () => {
  it('year が整数でないと wrongType', () => {
    expect(yearIssues((d) => (d.year = '2024'))).toEqual(expect.arrayContaining([at('wrongType', 'year')]))
  })

  it('filing・status・opening.mode が決まった値でないと invalidValue', () => {
    expect(yearIssues((d) => (d.filing = 'red'))).toEqual([at('invalidValue', 'filing')])
    expect(yearIssues((d) => (d.status = 'done'))).toEqual([at('invalidValue', 'status')])
    expect(yearIssues((d) => (d.opening.mode = 'auto'))).toEqual([at('invalidValue', 'opening.mode')])
  })

  it('status が closed で closedAt が null なら missingClosedAt', () => {
    expect(yearIssues((d) => (d.status = 'closed'))).toEqual([at('missingClosedAt', 'closedAt')])
  })

  it('status が closed で closedAt が日時ならよい', () => {
    expect(
      yearIssues((d) => {
        d.status = 'closed'
        d.closedAt = '2025-03-10T12:00:00+09:00'
      }),
    ).toEqual([])
  })

  it('opening.mode が followPrevious で from・fromRevision に値があってもよい', () => {
    expect(
      yearIssues((d) => {
        d.opening = { mode: 'followPrevious', from: '2023.json', fromRevision: 412 }
      }),
    ).toEqual([])
  })
})

describe('伝票', () => {
  describe('金額', () => {
    it('上限ちょうどはよい', () => {
      expect(
        yearIssues((d) => {
          d.vouchers[0].lines[0].debit.amount = MAX_AMOUNT
          d.vouchers[0].lines[0].credit.amount = MAX_AMOUNT
        }),
      ).toEqual([])
    })

    it('上限を1超えると outOfRange', () => {
      expect(
        yearIssues((d) => {
          d.vouchers[0].lines[0].debit.amount = MAX_AMOUNT + 1
          d.vouchers[0].lines[0].credit.amount = MAX_AMOUNT + 1
        }),
      ).toEqual([
        at('outOfRange', 'vouchers[0].lines[0].debit.amount'),
        at('outOfRange', 'vouchers[0].lines[0].credit.amount'),
      ])
    })

    it('0円は outOfRange（1以上）', () => {
      expect(
        yearIssues((d) => {
          d.vouchers[0].lines[0].debit.amount = 0
          d.vouchers[0].lines[0].credit.amount = 0
        }),
      ).toEqual([
        at('outOfRange', 'vouchers[0].lines[0].debit.amount'),
        at('outOfRange', 'vouchers[0].lines[0].credit.amount'),
      ])
    })

    it('1円はよい', () => {
      expect(
        yearIssues((d) => {
          d.vouchers[0].lines[0].debit.amount = 1
          d.vouchers[0].lines[0].credit.amount = 1
        }),
      ).toEqual([])
    })

    it('文字列の金額は wrongType', () => {
      expect(yearIssues((d) => (d.vouchers[3].lines[0].debit.amount = '1320'))).toEqual(
        expect.arrayContaining([at('wrongType', 'vouchers[3].lines[0].debit.amount')]),
      )
    })
  })

  describe('no', () => {
    it('重なると、あとに出た方が duplicateNo', () => {
      expect(yearIssues((d) => (d.vouchers[4].no = 2))).toEqual([at('duplicateNo', 'vouchers[4].no')])
    })

    it('0 は outOfRange、小数は wrongType', () => {
      expect(yearIssues((d) => (d.vouchers[0].no = 0))).toEqual([at('outOfRange', 'vouchers[0].no')])
      expect(yearIssues((d) => (d.vouchers[0].no = 1.5))).toEqual([at('wrongType', 'vouchers[0].no')])
    })

    it('no の順に並んでいなくても失敗にしない（並べるのは書き出し）', () => {
      expect(yearIssues((d) => d.vouchers.reverse())).toEqual([])
    })
  })

  describe('日付', () => {
    it('2月29日は、うるう年ならよい（見本の vouchers[1] は2024-02-29）', () => {
      expect(yearIssues((d) => (d.assets[0].acquiredOn = '2020-02-29'))).toEqual([])
    })

    it('平年の2月29日は invalidDate', () => {
      expect(yearIssues((d) => (d.assets[0].acquiredOn = '2023-02-29'))).toEqual([at('invalidDate', 'assets[0].acquiredOn')])
    })

    it.each([
      ['無い日付', '2024-02-30'],
      ['区切りが違う', '2024/01/20'],
      ['桁が足りない', '2024-1-20'],
      ['13月', '2024-13-01'],
    ])('伝票の日付が%sなら invalidDate', (_, date) => {
      expect(yearIssues((d) => (d.vouchers[0].date = date))).toEqual([at('invalidDate', 'vouchers[0].date')])
    })

    it('確定した伝票の日付がその年でないと dateOutOfYear', () => {
      expect(yearIssues((d) => (d.vouchers[0].date = '2023-12-31'))).toEqual([at('dateOutOfYear', 'vouchers[0].date')])
      expect(yearIssues((d) => (d.vouchers[0].date = '2025-01-01'))).toEqual([at('dateOutOfYear', 'vouchers[0].date')])
    })

    it('年の初日と最後の日はよい', () => {
      expect(yearIssues((d) => (d.vouchers[0].date = '2024-01-01'))).toEqual([])
      expect(yearIssues((d) => (d.vouchers[0].date = '2024-12-31'))).toEqual([])
    })

    it('決算整理の伝票の日付がその年の12月31日でないと closingDateMismatch', () => {
      expect(yearIssues((d) => (d.vouchers[6].date = '2024-12-30'))).toEqual([at('closingDateMismatch', 'vouchers[6].date')])
    })

    it('カードの利用・引き落としの日付が無い日付なら invalidDate', () => {
      expect(yearIssues((d) => (d.cardUses[0].payDate = '2024-04-31'))).toEqual([at('invalidDate', 'cardUses[0].payDate')])
      expect(yearIssues((d) => (d.vouchers[4].origin.payDate = '2024-04-31'))).toEqual([
        at('invalidDate', 'vouchers[4].origin.payDate'),
      ])
    })
  })

  describe('確定した伝票', () => {
    it('貸借が1円ずれると unbalanced', () => {
      expect(yearIssues((d) => (d.vouchers[1].lines[0].debit.amount = 70001))).toEqual([at('unbalanced', 'vouchers[1].lines')])
    })

    it('行が0件だと noLines', () => {
      expect(yearIssues((d) => (d.vouchers[1].lines = []))).toEqual([at('noLines', 'vouchers[1].lines')])
    })

    it('借方も貸方も無い行は emptyLine', () => {
      expect(yearIssues((d) => d.vouchers[1].lines.push({ debit: null, credit: null, text: '' }))).toEqual([
        at('emptyLine', 'vouchers[1].lines[3]'),
      ])
    })

    it('科目の ID が null だと missingValue', () => {
      expect(yearIssues((d) => (d.vouchers[1].lines[1].debit.accountId = null))).toEqual(
        expect.arrayContaining([at('missingValue', 'vouchers[1].lines[1].debit.accountId')]),
      )
    })

    it('金額が null だと missingValue', () => {
      expect(yearIssues((d) => (d.vouchers[1].lines[1].debit.amount = null))).toEqual(
        expect.arrayContaining([at('missingValue', 'vouchers[1].lines[1].debit.amount')]),
      )
    })

    it('日付が null だと missingValue', () => {
      expect(yearIssues((d) => (d.vouchers[0].date = null))).toEqual([at('missingValue', 'vouchers[0].date')])
    })

    it('科目の一覧に無い accountId は unknownAccount', () => {
      expect(yearIssues((d) => (d.vouchers[0].lines[0].debit.accountId = 'k_999'))).toEqual(
        expect.arrayContaining([at('unknownAccount', 'vouchers[0].lines[0].debit.accountId')]),
      )
    })

    it('その科目の補助科目でない subAccountId は unknownSubAccount', () => {
      expect(yearIssues((d) => (d.vouchers[0].lines[0].debit.subAccountId = SUB_ACCOUNT.bankA))).toEqual(
        expect.arrayContaining([at('unknownSubAccount', 'vouchers[0].lines[0].debit.subAccountId')]),
      )
    })
  })

  describe('入力途中の伝票', () => {
    it('科目の ID・金額が null でもよい（見本の vouchers[2]）', () => {
      expect(
        yearIssues((d) => {
          d.vouchers[2].lines[0].debit.amount = null
          d.vouchers[2].lines[0].credit.accountId = null
          d.vouchers[2].lines[0].credit.accountName = null
        }),
      ).toEqual([])
    })

    it('行が0件でも、貸借がそろっていなくてもよい', () => {
      expect(yearIssues((d) => (d.vouchers[2].lines = []))).toEqual([])
      expect(
        yearIssues((d) => {
          d.vouchers[2].lines[0].credit.amount = 100
        }),
      ).toEqual([])
    })

    it('日付がその年でなくても失敗にしない（その年の決まりは確定した伝票だけ）', () => {
      expect(yearIssues((d) => (d.vouchers[2].date = '2023-06-01'))).toEqual([])
    })

    it('日付が null でもよい', () => {
      expect(yearIssues((d) => (d.vouchers[2].date = null))).toEqual([])
    })

    it('日付が null でなければ、日付の形を調べる', () => {
      expect(yearIssues((d) => (d.vouchers[2].date = '2024-02-30'))).toEqual([at('invalidDate', 'vouchers[2].date')])
    })

    it('科目の ID が null でなければ、一覧にあるかを調べる', () => {
      expect(yearIssues((d) => (d.vouchers[2].lines[0].credit.accountId = 'k_999'))).toEqual([
        at('unknownAccount', 'vouchers[2].lines[0].credit.accountId'),
      ])
    })

    it('金額が null でなければ、範囲を調べる', () => {
      expect(yearIssues((d) => (d.vouchers[2].lines[0].debit.amount = 0))).toEqual([
        at('outOfRange', 'vouchers[2].lines[0].debit.amount'),
      ])
    })
  })

  // 科目の ID が null の欄だけ、名前も null。補助科目も同じ。
  // 名前の文字列が科目の一覧と同じかは調べない（保存のたびに一覧から書き直すため）。
  describe('伝票の行の名前', () => {
    it('入力途中の伝票で、科目の ID と名前がどちらも null ならよい', () => {
      expect(
        yearIssues((d) => {
          d.vouchers[2].lines[0].credit.accountId = null
          d.vouchers[2].lines[0].credit.accountName = null
        }),
      ).toEqual([])
    })

    it('科目の ID が null なのに accountName が文字列だと mustBeNull', () => {
      expect(yearIssues((d) => (d.vouchers[2].lines[0].debit.accountName = '現金'))).toEqual([
        at('mustBeNull', 'vouchers[2].lines[0].debit.accountName'),
      ])
      expect(yearIssues((d) => (d.vouchers[2].lines[0].debit.accountName = ''))).toEqual([
        at('mustBeNull', 'vouchers[2].lines[0].debit.accountName'),
      ])
    })

    it('科目の ID があるのに accountName が null だと wrongType（確定・入力途中とも）', () => {
      expect(yearIssues((d) => (d.vouchers[0].lines[0].debit.accountName = null))).toEqual([
        at('wrongType', 'vouchers[0].lines[0].debit.accountName'),
      ])
      expect(yearIssues((d) => (d.vouchers[2].lines[0].credit.accountName = null))).toEqual([
        at('wrongType', 'vouchers[2].lines[0].credit.accountName'),
      ])
    })

    it('subAccountId が null なのに subAccountName が文字列だと mustBeNull（確定・入力途中とも）', () => {
      expect(yearIssues((d) => (d.vouchers[1].lines[0].debit.subAccountName = '残っていた名前'))).toEqual([
        at('mustBeNull', 'vouchers[1].lines[0].debit.subAccountName'),
      ])
      expect(yearIssues((d) => (d.vouchers[2].lines[0].debit.subAccountName = '残っていた名前'))).toEqual([
        at('mustBeNull', 'vouchers[2].lines[0].debit.subAccountName'),
      ])
    })

    it('subAccountId があるのに subAccountName が null だと wrongType', () => {
      expect(yearIssues((d) => (d.vouchers[0].lines[0].debit.subAccountName = null))).toEqual([
        at('wrongType', 'vouchers[0].lines[0].debit.subAccountName'),
      ])
    })

    it('名前が科目の一覧の名前と違っても失敗にしない（古い名前のファイルも読める）', () => {
      expect(
        yearIssues((d) => {
          d.vouchers[0].lines[0].debit.accountName = '古い名前'
          d.vouchers[0].lines[0].debit.subAccountName = '古い補助科目'
        }),
      ).toEqual([])
    })

    it('科目の ID の型が違うときは、accountName が null でも失敗を重ねない', () => {
      expect(
        yearIssues((d) => {
          d.vouchers[0].lines[0].debit.accountId = 1
          d.vouchers[0].lines[0].debit.accountName = null
        }),
      ).toEqual([at('wrongType', 'vouchers[0].lines[0].debit.accountId')])
    })

    it('確定した伝票で科目の ID が null のときは missingValue だけで、名前の失敗を重ねない', () => {
      expect(
        yearIssues((d) => {
          d.vouchers[1].lines[1].debit.accountId = null
          d.vouchers[1].lines[1].debit.accountName = null
        }),
      ).toEqual([at('missingValue', 'vouchers[1].lines[1].debit.accountId')])
    })
  })

  describe('出納帳の伝票', () => {
    it('貸方が無いと cashbookShape', () => {
      expect(yearIssues((d) => (d.vouchers[0].lines[0].credit = null))).toEqual(
        expect.arrayContaining([at('cashbookShape', 'vouchers[0].lines[0].credit')]),
      )
    })

    it('借方が無いと cashbookShape', () => {
      expect(yearIssues((d) => (d.vouchers[0].lines[0].debit = null))).toEqual(
        expect.arrayContaining([at('cashbookShape', 'vouchers[0].lines[0].debit')]),
      )
    })

    it('行が2つだと cashbookShape', () => {
      expect(yearIssues((d) => d.vouchers[0].lines.push({ ...d.vouchers[0].lines[0] }))).toEqual([
        at('cashbookShape', 'vouchers[0].lines'),
      ])
    })
  })

  describe('origin', () => {
    it('出納帳の伝票に origin があると originMismatch', () => {
      expect(yearIssues((d) => (d.vouchers[0].origin = { source: 'ringo', line: 1 }))).toEqual([
        at('originMismatch', 'vouchers[0].origin'),
      ])
    })

    it('カードの利用の伝票の origin が null だと originMismatch', () => {
      expect(yearIssues((d) => (d.vouchers[3].origin = null))).toEqual([at('originMismatch', 'vouchers[3].origin')])
    })

    it('取り込みの origin.line が無いと missingKey', () => {
      expect(yearIssues((d) => delete d.vouchers[5].origin.line)).toEqual([at('missingKey', 'vouchers[5].origin.line')])
    })

    // 取り込み元の値（保存形式.md 4.3、旧#60）: ringo は RingoKeiriTien、yayoi は弥生会計の形の CSV（freee から弥生会計の形で書き出したものを含む）、
    // moneyforward はマネーフォワードの形の CSV、csv は列を選んで読んだ CSV。version は2のまま
    it.each(['ringo', 'yayoi', 'moneyforward', 'csv'])('取り込みの origin.source は %s ならよい（見本の vouchers[5]）', (source) => {
      expect(yearIssues((d) => (d.vouchers[5].origin.source = source))).toEqual([])
    })

    it('取り込みの origin.source が決まった4つの値でないと invalidValue', () => {
      for (const source of ['otherApp', 'Ringo', 'Yayoi', 'freee', 'moneyForward', 'CSV', '']) {
        expect(yearIssues((d) => (d.vouchers[5].origin.source = source))).toEqual([at('invalidValue', 'vouchers[5].origin.source')])
      }
    })

    it('kind が決まった値でないと invalidValue', () => {
      expect(yearIssues((d) => (d.vouchers[1].kind = 'manual'))).toEqual(expect.arrayContaining([at('invalidValue', 'vouchers[1].kind')]))
    })
  })
})

describe('カードの利用', () => {
  it('科目の一覧に無い accountId は unknownAccount', () => {
    expect(yearIssues((d) => (d.cardUses[0].accountId = 'k_999'))).toEqual([at('unknownAccount', 'cardUses[0].accountId')])
  })

  it('cardId はその年の帳簿のファイルだけでは確かめられないので調べない', () => {
    expect(yearIssues((d) => (d.cardUses[0].cardId = 'c_000000000000'))).toEqual([])
  })

  it('金額が上限ちょうどならよく、1超えると outOfRange', () => {
    expect(yearIssues((d) => (d.cardUses[0].amount = MAX_AMOUNT))).toEqual([])
    expect(yearIssues((d) => (d.cardUses[0].amount = MAX_AMOUNT + 1))).toEqual([at('outOfRange', 'cardUses[0].amount')])
  })

  describe('入力途中のカードの利用', () => {
    it('科目の ID・金額が null でもよい（見本の cardUses[2]）', () => {
      expect(
        yearIssues((d) => {
          d.cardUses[0].draft = true
          d.cardUses[0].accountId = null
          d.cardUses[0].amount = null
        }),
      ).toEqual([])
    })

    it('日付が null でもよい', () => {
      expect(yearIssues((d) => (d.cardUses[2].date = null))).toEqual([])
    })

    it('日付が null でなければ、日付の形を調べる', () => {
      expect(yearIssues((d) => (d.cardUses[2].date = '2024-02-30'))).toEqual([at('invalidDate', 'cardUses[2].date')])
    })

    it('科目の ID が null でなければ、一覧にあるかを調べる', () => {
      expect(yearIssues((d) => (d.cardUses[2].accountId = 'k_999'))).toEqual([at('unknownAccount', 'cardUses[2].accountId')])
    })

    it('金額が null でなければ、範囲を調べる', () => {
      expect(yearIssues((d) => (d.cardUses[2].amount = MAX_AMOUNT + 1))).toEqual([at('outOfRange', 'cardUses[2].amount')])
      expect(yearIssues((d) => (d.cardUses[2].amount = 1.5))).toEqual([at('wrongType', 'cardUses[2].amount')])
    })

    // 入力途中の行は、出納帳の入力途中の伝票と同じく 0〜100 を持てる（保存形式.md 4.4、order の回答2）
    it.each([0, 100])('個別の按分の割合が %s でもよい', (businessPercent) => {
      expect(yearIssues((d) => (d.cardUses[2].businessPercent = businessPercent))).toEqual([])
    })

    it.each([-1, 101])('個別の按分の割合が %s だと outOfRange', (businessPercent) => {
      expect(yearIssues((d) => (d.cardUses[2].businessPercent = businessPercent))).toEqual([at('outOfRange', 'cardUses[2].businessPercent')])
    })

    it('draft が真偽でないときは、draft の wrongType だけ（null の科目の ID・金額は重ねない）', () => {
      expect(
        yearIssues((d) => {
          d.cardUses[2].draft = 'yes'
        }),
      ).toEqual([at('wrongType', 'cardUses[2].draft')])
    })
  })

  describe('入力途中でないカードの利用', () => {
    it('日付が null だと wrongType', () => {
      expect(yearIssues((d) => (d.cardUses[0].date = null))).toEqual([at('wrongType', 'cardUses[0].date')])
    })

    it('科目の ID が null だと wrongType', () => {
      expect(yearIssues((d) => (d.cardUses[0].accountId = null))).toEqual([at('wrongType', 'cardUses[0].accountId')])
      expect(
        yearIssues((d) => {
          d.cardUses[2].draft = false
          d.cardUses[2].amount = 880
        }),
      ).toEqual([at('wrongType', 'cardUses[2].accountId')])
    })

    // 帳簿に入った行は、今までどおり 1〜99 か null（保存形式.md 4.4、order の回答2）
    it.each([0, 100])('個別の按分の割合が %s だと outOfRange', (businessPercent) => {
      expect(yearIssues((d) => (d.cardUses[0].businessPercent = businessPercent))).toEqual([at('outOfRange', 'cardUses[0].businessPercent')])
    })

    it.each([1, 99, null])('個別の按分の割合が %s ならよい', (businessPercent) => {
      expect(yearIssues((d) => (d.cardUses[0].businessPercent = businessPercent))).toEqual([])
    })

    it('金額が null だと wrongType', () => {
      expect(yearIssues((d) => (d.cardUses[0].amount = null))).toEqual([at('wrongType', 'cardUses[0].amount')])
      expect(
        yearIssues((d) => {
          d.cardUses[2].draft = false
          d.cardUses[2].accountId = 'k_087'
        }),
      ).toEqual([at('wrongType', 'cardUses[2].amount')])
    })
  })
})

describe('資産', () => {
  it('科目の一覧に無い accountId は unknownAccount', () => {
    expect(yearIssues((d) => (d.assets[0].accountId = 'k_999'))).toEqual([at('unknownAccount', 'assets[0].accountId')])
  })

  it('disposedOn は null か日付', () => {
    expect(yearIssues((d) => (d.assets[0].disposedOn = '2024-08-01'))).toEqual([])
    expect(yearIssues((d) => (d.assets[0].disposedOn = '2024-08-32'))).toEqual([at('invalidDate', 'assets[0].disposedOn')])
  })
})

describe('複数の誤り', () => {
  it('事業所のファイルの誤りを全部返す（最初の1つで止めない）', () => {
    const issues = officeIssues((d) => {
      d.revision = '1'
      d.accounts[0].side = 'left'
      d.cards[1].payDay = 10
      d.allocations[0].businessPercent = 101
    })
    expect(issues).toEqual(
      expect.arrayContaining([
        at('wrongType', 'revision'),
        at('invalidValue', 'accounts[0].side'),
        at('mustBeNull', 'cards[1].payDay'),
        at('outOfRange', 'allocations[0].businessPercent'),
      ]),
    )
    expect(issues).toHaveLength(4)
  })

  it('その年の帳簿のファイルの誤りを全部返す（最初の1つで止めない）', () => {
    const issues = yearIssues((d) => {
      d.filing = 'red'
      d.vouchers[0].date = '2023-12-31'
      d.vouchers[1].lines[0].debit.amount = 70001
      d.vouchers[6].date = '2024-12-30'
      d.cardUses[1].accountId = 'k_999'
    })
    expect(issues).toEqual(
      expect.arrayContaining([
        at('invalidValue', 'filing'),
        at('dateOutOfYear', 'vouchers[0].date'),
        at('unbalanced', 'vouchers[1].lines'),
        at('closingDateMismatch', 'vouchers[6].date'),
        at('unknownAccount', 'cardUses[1].accountId'),
      ]),
    )
    expect(issues).toHaveLength(5)
  })

  // 1つの項目に、一方を直しても残る誤りが2つあるときは、両方を返す。
  describe('互いに独立した誤り', () => {
    const LONG_NAME = 'あ'.repeat(31)

    it('科目の名前が30文字を超えて重なると、nameTooLong と duplicateName', () => {
      expect(
        officeIssues((d) => {
          d.accounts[2].name = LONG_NAME
          d.accounts[5].name = LONG_NAME
        }),
      ).toEqual([
        at('nameTooLong', 'accounts[2].name'),
        at('nameTooLong', 'accounts[5].name'),
        at('duplicateName', 'accounts[5].name'),
      ])
    })

    it('科目の名前が30文字を超えても、重なっていなければ nameTooLong だけ', () => {
      expect(
        officeIssues((d) => {
          d.accounts[2].name = LONG_NAME
          d.accounts[5].name = 'い'.repeat(31)
        }),
      ).toEqual([at('nameTooLong', 'accounts[2].name'), at('nameTooLong', 'accounts[5].name')])
    })

    it('補助科目の名前が30文字を超えて重なると、nameTooLong と duplicateName', () => {
      expect(
        officeIssues((d) => {
          d.accounts[ORDINARY_DEPOSIT].subAccounts[0].name = LONG_NAME
          d.accounts[ORDINARY_DEPOSIT].subAccounts[1].name = LONG_NAME
        }),
      ).toEqual([
        at('nameTooLong', `accounts[${ORDINARY_DEPOSIT}].subAccounts[0].name`),
        at('nameTooLong', `accounts[${ORDINARY_DEPOSIT}].subAccounts[1].name`),
        at('duplicateName', `accounts[${ORDINARY_DEPOSIT}].subAccounts[1].name`),
      ])
    })

    it('確定した伝票に空の行があり、貸借もずれていると、emptyLine と unbalanced', () => {
      expect(
        yearIssues((d) => {
          d.vouchers[1].lines[0].debit.amount = 70001
          d.vouchers[1].lines.push({ debit: null, credit: null, text: '' })
        }),
      ).toEqual([at('emptyLine', 'vouchers[1].lines[3]'), at('unbalanced', 'vouchers[1].lines')])
    })

    it('出納帳の伝票の行が2つで、貸借もずれていると、cashbookShape と unbalanced', () => {
      expect(
        yearIssues((d) => {
          const line = d.vouchers[0].lines[0]
          d.vouchers[0].lines.push({ ...line, debit: { ...line.debit, amount: line.debit.amount + 1 } })
        }),
      ).toEqual([at('cashbookShape', 'vouchers[0].lines'), at('unbalanced', 'vouchers[0].lines')])
    })

    it('出納帳の伝票の行が2つで、片方が無い行もあると、どちらも cashbookShape（unbalanced は重ねない）', () => {
      expect(yearIssues((d) => d.vouchers[0].lines.push({ ...d.vouchers[0].lines[0], credit: null }))).toEqual([
        at('cashbookShape', 'vouchers[0].lines'),
        at('cashbookShape', 'vouchers[0].lines[1].credit'),
      ])
    })

    it('伝票の行の subAccountId の型が違い、accountId も一覧に無いと、wrongType と unknownAccount', () => {
      expect(
        yearIssues((d) => {
          d.vouchers[0].lines[0].debit.subAccountId = 1
          d.vouchers[0].lines[0].debit.accountId = 'k_999'
        }),
      ).toEqual([
        at('wrongType', 'vouchers[0].lines[0].debit.subAccountId'),
        at('unknownAccount', 'vouchers[0].lines[0].debit.accountId'),
      ])
    })

    it('伝票の行の subAccountId の型が違っても、accountId が一覧にあれば wrongType だけ', () => {
      expect(yearIssues((d) => (d.vouchers[0].lines[0].debit.subAccountId = 1))).toEqual([
        at('wrongType', 'vouchers[0].lines[0].debit.subAccountId'),
      ])
    })

    it('オブジェクトでない行があっても、ほかの空の行は emptyLine（合計を出せないので unbalanced は出さない）', () => {
      expect(
        yearIssues((d) => {
          d.vouchers[1].lines[0] = 1
          d.vouchers[1].lines.push({ debit: null, credit: null, text: '' })
        }),
      ).toEqual([at('wrongType', 'vouchers[1].lines[0]'), at('emptyLine', 'vouchers[1].lines[3]')])
    })

    it('オブジェクトでない行だけなら wrongType だけ', () => {
      expect(yearIssues((d) => (d.vouchers[1].lines[0] = 1))).toEqual([at('wrongType', 'vouchers[1].lines[0]')])
    })

    it('no が範囲の外で重なると、outOfRange と duplicateNo', () => {
      expect(
        yearIssues((d) => {
          d.vouchers[0].no = 0
          d.vouchers[1].no = 0
        }),
      ).toEqual([at('outOfRange', 'vouchers[0].no'), at('outOfRange', 'vouchers[1].no'), at('duplicateNo', 'vouchers[1].no')])
    })
  })
})

describe('例外を投げない', () => {
  it.each([
    ['null', null],
    ['配列', []],
    ['空のオブジェクト', {}],
  ])('%sを渡しても例外を投げずに失敗を返す', (_, value) => {
    expect(() => validateOfficeFile(value)).not.toThrow()
    expect(() => validateYearFile(value)).not.toThrow()
    expect(validateOfficeFile(value).length).toBeGreaterThan(0)
    expect(validateYearFile(value).length).toBeGreaterThan(0)
  })

  it('中の配列や行の形が壊れていても例外を投げない', () => {
    const value = broken(createSampleYear(), (d) => {
      d.accounts[0] = null
      d.accounts[1].subAccounts = 'x'
      d.vouchers[0] = 'x'
      d.vouchers[1].lines = null
      d.vouchers[3].lines[0] = 1
      d.vouchers[4].lines[0].debit = 'x'
      d.cardUses = [null]
      d.opening = null
    })
    expect(() => validateYearFile(value)).not.toThrow()
    expect(validateYearFile(value).length).toBeGreaterThan(0)
  })
})


describe('入力途中の伝票で、科目が null の欄の補助科目', () => {
  it('ファイルにある補助科目の ID ならよい', () => {
    expect(
      yearIssues((d) => {
        d.vouchers[2].lines[0].debit.subAccountId = SUB_ACCOUNT.bankA
        d.vouchers[2].lines[0].debit.subAccountName = 'A銀行'
      }),
    ).toEqual([])
  })

  it('ファイルに無い補助科目の ID は unknownSubAccount', () => {
    expect(
      yearIssues((d) => {
        d.vouchers[2].lines[0].debit.subAccountId = 's_000000000000'
        d.vouchers[2].lines[0].debit.subAccountName = '無い補助科目'
      }),
    ).toEqual([at('unknownSubAccount', 'vouchers[2].lines[0].debit.subAccountId')])
  })
})
