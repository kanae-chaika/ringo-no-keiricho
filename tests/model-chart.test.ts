import { describe, expect, it } from 'vitest'
import { CATEGORIES, CATEGORY_TREE, FORM_LINES, FORM_LINE_NAMES, MAX_ACCOUNT_NAME_LENGTH, ROLE_KEYS, TOTALS, formLineChoices, formLineName, nameOfTotal, statementOfTotal } from '@core/model'

// 勘定科目の初期データ.md の2章（区分）・3章（集計先）・5章（役割）。

describe('区分', () => {
  it('18個あり、並び順が表のとおり', () => {
    expect(CATEGORIES.map((category) => category.key)).toEqual([
      'cash',
      'otherCurrent',
      'tangible',
      'intangible',
      'investment',
      'deferred',
      'currentLiab',
      'fixedLiab',
      'allowance',
      'equity',
      'sales',
      'purchases',
      'sga',
      'nonOpIncome',
      'nonOpExpense',
      'extraIncome',
      'extraLoss',
      'other',
    ])
  })

  it('キーが重ならない', () => {
    const keys = CATEGORIES.map((category) => category.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('区分の集計先が、集計先に存在する', () => {
    const totalKeys = new Set<string>(TOTALS.map((total) => total.key))
    for (const category of CATEGORIES) {
      expect(totalKeys, category.key).toContain(category.total)
    }
  })

  // 2章の表の「集計先」は行の名前で書かれている。3章の行の名前から引いたキーと合うこと。
  it('区分の集計先が、2章の表の集計先の行と合っている', () => {
    const totalKeyByName = new Map<string, string>(TOTALS.map((total) => [total.name, total.key]))
    const expectedTotalNames: Record<string, string> = {
      cash: '現預金合計',
      otherCurrent: 'その他の流動資産合計',
      tangible: '有形固定資産合計',
      intangible: '無形固定資産合計',
      investment: '投資等合計',
      deferred: '繰延資産合計',
      currentLiab: '流動負債合計',
      fixedLiab: '固定負債合計',
      allowance: '引当金合計',
      equity: '純資産の部合計',
      sales: '収入金額合計',
      purchases: '当期商品仕入高',
      sga: '経費合計',
      nonOpIncome: '収入金額合計',
      nonOpExpense: '経費合計',
      extraIncome: '収入金額合計',
      extraLoss: '経費合計',
      other: '繰入額等合計',
    }
    const actual = Object.fromEntries(CATEGORIES.map((category) => [category.key, category.total]))
    const expected = Object.fromEntries(
      Object.entries(expectedTotalNames).map(([key, name]) => [key, totalKeyByName.get(name)]),
    )
    expect(actual).toEqual(expected)
    // 区分のキーをそのまま集計先にする誤りを、キーが違う区分で確かめる。
    expect(actual).toMatchObject({
      sales: 'income',
      purchases: 'purchase',
      sga: 'expense',
      nonOpIncome: 'income',
      nonOpExpense: 'expense',
      extraIncome: 'income',
      extraLoss: 'expense',
      other: 'provision',
    })
  })

  it('貸借が表のとおり', () => {
    const creditKeys = CATEGORIES.filter((category) => category.side === 'credit').map(
      (category) => category.key,
    )
    expect(creditKeys).toEqual([
      'currentLiab',
      'fixedLiab',
      'allowance',
      'equity',
      'sales',
      'nonOpIncome',
      'extraIncome',
    ])
    expect(CATEGORIES.every((category) => category.side === 'debit' || category.side === 'credit')).toBe(
      true,
    )
  })

  it('科目を追加できないのは、純資産の部とその他だけ', () => {
    expect(
      CATEGORIES.filter((category) => !category.canAddAccount).map((category) => category.key),
    ).toEqual(['equity', 'other'])
  })

  it('名前が表のとおり（例: 現預金）', () => {
    expect(CATEGORIES[0]).toMatchObject({ key: 'cash', name: '資産の部／流動資産／現預金' })
    expect(CATEGORIES.find((category) => category.key === 'nonOpExpense')?.name).toBe(
      '営業外損益／営業外費用',
    )
  })
})

describe('集計先', () => {
  it('17個あり、並び順が表のとおり', () => {
    expect(TOTALS.map((total) => total.key)).toEqual([
      'cash',
      'otherCurrent',
      'tangible',
      'intangible',
      'investment',
      'deferred',
      'currentLiab',
      'fixedLiab',
      'allowance',
      'equity',
      'income',
      'openingStock',
      'purchase',
      'closingStock',
      'expense',
      'reversal',
      'provision',
    ])
  })

  it('キーが重ならない', () => {
    const keys = TOTALS.map((total) => total.key)
    expect(new Set(keys).size).toBe(keys.length)
  })

  it('行の名前が重ならない', () => {
    const names = TOTALS.map((total) => total.name)
    expect(new Set(names).size).toBe(names.length)
  })

  it('帳票が表のとおり（equity までが貸借対照表、income からが損益計算書）', () => {
    const statements = TOTALS.map((total) => total.statement)
    expect(statements.slice(0, 10).every((statement) => statement === 'balanceSheet')).toBe(true)
    expect(statements.slice(10).every((statement) => statement === 'incomeStatement')).toBe(true)
  })

  it('合計での扱いが表のとおり', () => {
    expect(TOTALS.filter((total) => total.side === 'credit').map((total) => total.key)).toEqual([
      'currentLiab',
      'fixedLiab',
      'allowance',
      'equity',
      'income',
      'closingStock',
      'reversal',
    ])
    expect(TOTALS.every((total) => total.side === 'debit' || total.side === 'credit')).toBe(true)
  })
})

describe('役割', () => {
  it('6個あり、重ならない', () => {
    expect([...ROLE_KEYS].sort()).toEqual(
      ['accumulatedDepreciation', 'capital', 'depreciation', 'ownerDraw', 'ownerLoan', 'unpaid'],
    )
    expect(new Set(ROLE_KEYS).size).toBe(6)
  })
})

// 区分の木（docs/design/Kamoku.dc.html の左の一覧）。区分の名前を「／」で分けて作る。

describe('区分の木', () => {
  it('見本の順に24行あり、親は区分を持たず、葉は区分を1つずつ持つ', () => {
    expect(CATEGORY_TREE.map((item) => `${'  '.repeat(item.depth)}${item.label}`)).toEqual([
      '資産の部',
      '  流動資産',
      '    現預金',
      '    その他の流動資産',
      '  固定資産',
      '    有形固定資産',
      '    無形固定資産',
      '    投資等',
      '  繰延資産',
      '負債の部',
      '  流動負債',
      '  固定負債',
      '  引当金',
      '純資産の部',
      '売上関係',
      '仕入関係',
      '販売費及び一般管理費',
      '営業外損益',
      '  営業外収益',
      '  営業外費用',
      '特別損益',
      '  特別利益',
      '  特別損失',
      'その他',
    ])
    const leaves = CATEGORY_TREE.filter((item) => item.category !== null)
    expect(leaves.map((item) => item.category)).toEqual(CATEGORIES.map((category) => category.key))
    expect(CATEGORY_TREE.filter((item) => item.category === null).map((item) => item.label)).toEqual(['資産の部', '流動資産', '固定資産', '負債の部', '営業外損益', '特別損益'])
  })
})

describe('集計先が載る帳票', () => {
  it('現預金合計は貸借対照表、経費合計は損益計算書', () => {
    expect(statementOfTotal('cash')).toBe('balanceSheet')
    expect(statementOfTotal('equity')).toBe('balanceSheet')
    expect(statementOfTotal('expense')).toBe('incomeStatement')
    expect(statementOfTotal('provision')).toBe('incomeStatement')
  })

  // 区分の集計先の、帳票の行の名前（勘定科目の初期データ.md 2章の表の「集計先」）
  it('区分の集計先の名前は、2章の表の「集計先」のとおり', () => {
    expect(CATEGORIES.map((category) => [category.key, nameOfTotal(category.total)])).toEqual([
      ['cash', '現預金合計'],
      ['otherCurrent', 'その他の流動資産合計'],
      ['tangible', '有形固定資産合計'],
      ['intangible', '無形固定資産合計'],
      ['investment', '投資等合計'],
      ['deferred', '繰延資産合計'],
      ['currentLiab', '流動負債合計'],
      ['fixedLiab', '固定負債合計'],
      ['allowance', '引当金合計'],
      ['equity', '純資産の部合計'],
      ['sales', '収入金額合計'],
      ['purchases', '当期商品仕入高'],
      ['sga', '経費合計'],
      ['nonOpIncome', '収入金額合計'],
      ['nonOpExpense', '経費合計'],
      ['extraIncome', '収入金額合計'],
      ['extraLoss', '経費合計'],
      ['other', '繰入額等合計'],
    ])
  })
})

// 確定申告の欄の名前（勘定科目の初期データ.md 8章の表。空いている欄は、見本の候補の文字）

describe('確定申告の欄の名前', () => {
  it('どの欄にも、重ならない名前がある', () => {
    const names = FORM_LINES.map((key) => FORM_LINE_NAMES[key])
    expect(names.every((name) => name !== '')).toBe(true)
    expect(new Set(names).size).toBe(FORM_LINES.length)
    expect(Object.keys(FORM_LINE_NAMES).sort()).toEqual([...FORM_LINES].sort())
  })

  it('番号と名前は8章の表のとおり。空いている欄と、決算書に書かない欄は番号を持たない', () => {
    expect(FORM_LINE_NAMES.sales).toBe('① 売上（収入）金額（雑収入を含む）')
    expect(FORM_LINE_NAMES.supplies).toBe('⑰ 消耗品費')
    expect(FORM_LINE_NAMES.wages).toBe('⑳ 給料賃金')
    expect(FORM_LINE_NAMES.outsourcing).toBe('㉑ 外注工賃')
    expect(FORM_LINE_NAMES.provision).toBe('㊴ 貸倒引当金（繰入額等）')
    expect(FORM_LINE_NAMES.blank).toBe('空いている欄に書く')
    expect(FORM_LINE_NAMES.none).toBe('決算書に書かない')
  })
})

// 収入の3つの欄（Issue 旧#64「決まったこと」）。「家事消費」「その他の収入」を、売上の直後に足す。
// 欄の番号と名前は、その年度の申告の種類に合わせて出す。青色申告では ① に足すので ① の名前、白色申告では収支内訳書（一般用）の番号。
describe('家事消費・その他の収入の欄と、申告の種類ごとの名前', () => {
  it('「家事消費」「その他の収入」は、売上の直後に、この順で並ぶ', () => {
    expect(FORM_LINES.slice(0, 3)).toEqual(['sales', 'homeConsumption', 'otherIncome'])
  })

  it('青色申告の候補の名前は ① に足すことを示す。ほかの欄の名前は今のまま', () => {
    expect(FORM_LINE_NAMES.homeConsumption).toBe('① 家事消費')
    expect(FORM_LINE_NAMES.otherIncome).toBe('① その他の収入')
    expect(FORM_LINE_NAMES.sales).toBe('① 売上（収入）金額（雑収入を含む）')
    expect(FORM_LINE_NAMES.familyWages).toBe('㊳ 専従者給与')
  })

  it('青色申告の年度の名前は、どの欄も FORM_LINE_NAMES と同じ', () => {
    for (const key of FORM_LINES) expect(formLineName(key, 'blue')).toBe(FORM_LINE_NAMES[key])
  })

  it('白色申告の年度の名前は、収支内訳書（一般用）の番号と名前。空いている欄に出すもの・どこにも書かないものは番号を持たない', () => {
    const white = Object.fromEntries(FORM_LINES.map((key) => [key, formLineName(key, 'white')]))
    expect(white).toEqual({
      sales: '① 売上（収入）金額',
      homeConsumption: '② 家事消費',
      otherIncome: '③ その他の収入',
      openingStock: '⑤ 期首商品（製品）棚卸高',
      purchase: '⑥ 仕入金額',
      closingStock: '⑧ 期末商品（製品）棚卸高',
      wages: '⑪ 給料賃金',
      outsourcing: '⑫ 外注工賃',
      depreciation: '⑬ 減価償却費',
      badDebt: '⑭ 貸倒金',
      rent: '⑮ 地代家賃',
      interest: '⑯ 利子割引料',
      taxes: '㋑ 租税公課',
      shipping: '㋺ 荷造運賃',
      utilities: '㋩ 水道光熱費',
      travel: '㋥ 旅費交通費',
      communication: '㋭ 通信費',
      advertising: '㋬ 広告宣伝費',
      entertainment: '㋣ 接待交際費',
      insurance: '㋠ 損害保険料',
      repairs: '㋷ 修繕費',
      supplies: '㋦ 消耗品費',
      welfare: '㋸ 福利厚生費',
      misc: '㋹ 雑費',
      reversal: '③ 貸倒引当金（繰戻額等）',
      provision: '貸倒引当金（繰入額等）',
      familyWages: '専従者給与',
      blank: '空いている欄に書く',
      none: '決算書に書かない',
    })
    expect(new Set(Object.values(white)).size).toBe(FORM_LINES.length)
  })

  it('丸付きのカタカナは、収支内訳書の「その他の経費」の文字（イロハ順）', () => {
    // 見た目の似た文字と取り違えないよう、文字コードで確かめる（㋑ U+32D1 … ㋸ U+32F8、㋹ U+32F9）
    const codes = (['taxes', 'shipping', 'utilities', 'travel', 'communication', 'advertising', 'entertainment', 'insurance', 'repairs', 'supplies', 'welfare', 'misc'] as const).map(
      (key) => formLineName(key, 'white').codePointAt(0)?.toString(16),
    )
    expect(codes).toEqual(['32d1', '32fa', '32e9', '32e5', '32ed', '32ec', '32e3', '32e0', '32f7', '32e6', '32f8', '32f9'])
  })
})

// 確定申告の欄の候補（旧#36 の区分の表）。
// 「空いている欄に書く」は経費の3区分だけに出す。出さない区分でもすでに選んでいる勘定科目には残す。
describe('確定申告の欄の候補', () => {
  const EXPENSE_CATEGORIES = ['sga', 'nonOpExpense', 'extraLoss'] as const
  const NON_EXPENSE_CATEGORIES = ['sales', 'purchases', 'nonOpIncome', 'extraIncome'] as const

  it('販売費及び一般管理費・営業外費用・特別損失では、選んでいる値にかかわらず「空いている欄に書く」を出す', () => {
    for (const category of EXPENSE_CATEGORIES) {
      for (const current of [null, 'blank', 'misc', 'sales', 'none'] as const) {
        expect(formLineChoices(category, current)).toContain('blank')
      }
    }
  })

  it('売上関係・仕入関係・営業外収益・特別利益では、追加の欄にも、ほかの欄を選んでいる勘定科目にも出さない', () => {
    for (const category of NON_EXPENSE_CATEGORIES) {
      for (const current of [null, 'sales', 'purchase', 'misc', 'none'] as const) {
        expect(formLineChoices(category, current)).not.toContain('blank')
      }
    }
  })

  it('出さない区分でも、すでに「空いている欄に書く」を選んでいる勘定科目の候補には残す', () => {
    for (const category of NON_EXPENSE_CATEGORIES) {
      expect(formLineChoices(category, 'blank')).toContain('blank')
    }
  })

  it('「その他」の区分では、今と同じく出す', () => {
    expect(formLineChoices('other', 'provision')).toContain('blank')
    expect(formLineChoices('other', null)).toContain('blank')
  })

  it('「空いている欄に書く」のほかの候補は、どの区分でも全部の欄を8章の表の順に出す', () => {
    const others = FORM_LINES.filter((key) => key !== 'blank')
    expect(formLineChoices('sga', 'misc')).toEqual([...FORM_LINES])
    expect(formLineChoices('sales', 'sales')).toEqual(others)
    expect(formLineChoices('sales', 'blank')).toEqual([...FORM_LINES])
    expect(formLineChoices('extraIncome', null)).toEqual(others)
  })
})

describe('名前の長さの上限', () => {
  it('勘定科目・補助科目の名前は30文字まで（7章）', () => {
    expect(MAX_ACCOUNT_NAME_LENGTH).toBe(30)
  })
})
