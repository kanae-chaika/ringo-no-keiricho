import { describe, expect, it } from 'vitest'
import { CATEGORIES, ROLE_KEYS, TOTALS, createInitialAccounts } from '@core/model'
import type { Account } from '@core/model'

// 勘定科目の初期データ.md の4章の表（112行）。ID は表の並び順に k_001 から付く。
// 「外注費」だけは、並び順に関係なく k_112（あとから足したもので、ほかの勘定科目の番号を変えないため。保存形式.md 2章の ID の表）。

function findById(accounts: Account[], id: string): Account {
  const account = accounts.find((item) => item.id === id)
  if (!account) throw new Error(`${id} がない`)
  return account
}

describe('createInitialAccounts', () => {
  it('表の科目が112件ある', () => {
    expect(createInitialAccounts()).toHaveLength(112)
  })

  it('外注費のほかは、ID が k_001 から k_111 までの連番で、重なりも欠番もない', () => {
    const ids = createInitialAccounts()
      .filter((account) => account.name !== '外注費')
      .map((account) => account.id)
    const expected = Array.from({ length: 111 }, (_, index) => `k_${String(index + 1).padStart(3, '0')}`)
    expect(ids).toEqual(expected)
  })

  it('外注費は k_112 で、新聞図書費（k_097）と雑費（k_098）の間に入る', () => {
    const accounts = createInitialAccounts()
    const index = accounts.findIndex((account) => account.id === 'k_112')
    expect(accounts[index]).toEqual({
      id: 'k_112',
      name: '外注費',
      kana: 'GAICHUUHI',
      category: 'sga',
      side: 'debit',
      total: 'expense',
      role: null,
      formLine: 'outsourcing',
      visible: true,
      subAccounts: [],
    })
    expect(accounts[index - 1]).toMatchObject({ id: 'k_097', name: '新聞図書費' })
    expect(accounts[index + 1]).toMatchObject({ id: 'k_098', name: '雑費' })
  })

  it('外注費を足しても、ほかの勘定科目の ID は変わらない。k_112 は外注費の1つだけ', () => {
    const accounts = createInitialAccounts()
    expect(findById(accounts, 'k_098').name).toBe('雑費')
    expect(findById(accounts, 'k_099').name).toBe('雑収入')
    expect(findById(accounts, 'k_111').name).toBe('専従者給与')
    expect(accounts.filter((account) => account.id === 'k_112').map((account) => account.name)).toEqual(['外注費'])
    expect(new Set(accounts.map((account) => account.id)).size).toBe(accounts.length)
  })

  it('最初は現金、最後は専従者給与', () => {
    const accounts = createInitialAccounts()
    expect(accounts[0]).toMatchObject({ id: 'k_001', name: '現金', kana: 'GENKIN', category: 'cash' })
    expect(accounts[accounts.length - 1]).toMatchObject({
      id: 'k_111',
      name: '専従者給与',
      kana: 'SENJUUSHAKYUUYO',
      category: 'other',
      total: 'provision',
    })
  })

  it('保存形式.md の例の ID と名前が合っている', () => {
    const accounts = createInitialAccounts()
    expect(findById(accounts, 'k_004').name).toBe('普通預金')
    expect(findById(accounts, 'k_032').name).toBe('工具器具備品')
    expect(findById(accounts, 'k_083').name).toBe('通信費')
    expect(findById(accounts, 'k_094').name).toBe('地代家賃')
  })

  it('保存形式.md 3.1 の例（普通預金）と同じ項目を持つ', () => {
    expect(findById(createInitialAccounts(), 'k_004')).toEqual({
      id: 'k_004',
      name: '普通預金',
      kana: 'FUTSUUYOKIN',
      category: 'cash',
      side: 'debit',
      total: 'cash',
      role: null,
      // 〔版2〕貸借対照表の勘定科目は、確定申告の欄を持たない（保存形式.md 3.1）
      formLine: null,
      visible: true,
      subAccounts: [],
    })
  })

  it('役割の付いた科目は6つで、ID・名前・役割が表と合っている', () => {
    const withRole = createInitialAccounts()
      .filter((account) => account.role !== null)
      .map(({ id, name, role }) => ({ id, name, role }))
    expect(withRole).toEqual([
      { id: 'k_026', name: '事業主貸', role: 'ownerDraw' },
      { id: 'k_036', name: '減価償却累計額', role: 'accumulatedDepreciation' },
      { id: 'k_048', name: '未払金', role: 'unpaid' },
      { id: 'k_058', name: '事業主借', role: 'ownerLoan' },
      { id: 'k_061', name: '元入金', role: 'capital' },
      { id: 'k_093', name: '減価償却費', role: 'depreciation' },
    ])
  })

  it('どの科目も、区分・集計先・役割のキーが定義の中にある', () => {
    const categoryKeys = new Set<string>(CATEGORIES.map((category) => category.key))
    const totalKeys = new Set<string>(TOTALS.map((total) => total.key))
    const roleKeys = new Set<string>(ROLE_KEYS)
    for (const account of createInitialAccounts()) {
      expect(categoryKeys, account.id).toContain(account.category)
      expect(totalKeys, account.id).toContain(account.total)
      if (account.role !== null) expect(roleKeys, account.id).toContain(account.role)
    }
  })

  it('集計先が区分の集計先と違う科目は、表の「集計先」に書いてある6つだけ', () => {
    const totalByCategory = new Map<string, string>(
      CATEGORIES.map((category) => [category.key, category.total]),
    )
    const differing = createInitialAccounts()
      .filter((account) => account.total !== totalByCategory.get(account.category))
      .map(({ name, total }) => ({ name, total }))
    expect(differing).toEqual([
      { name: '期首商品棚卸高', total: 'openingStock' },
      { name: '期首製品棚卸高', total: 'openingStock' },
      { name: '期末商品棚卸高', total: 'closingStock' },
      { name: '期末製品棚卸高', total: 'closingStock' },
      { name: '貸倒引当金戻入', total: 'reversal' },
      { name: '貸倒引当金繰入', total: 'provision' },
    ])
  })

  // 区分のキーをそのまま集計先に入れる誤り（sga → sga など）を、キーが違う区分で確かめる。
  it('「集計先」が空の科目には、区分の集計先が入る', () => {
    const accounts = createInitialAccounts()
    const byName = (name: string) => accounts.find((account) => account.name === name)
    expect(byName('売上高')?.total).toBe('income')
    expect(byName('商品仕入高')?.total).toBe('purchase')
    expect(byName('通信費')?.total).toBe('expense')
    expect(byName('雑収入')?.total).toBe('income')
    expect(byName('支払利息')?.total).toBe('expense')
    expect(byName('固定資産売却益')?.total).toBe('income')
    expect(byName('固定資産売却損')?.total).toBe('expense')
  })

  // 区分の貸借を写すだけの誤りを、表で貸借が区分と違う科目で確かめる。
  it('貸借が区分と違う科目は、表のとおり8つ', () => {
    const sideByCategory = new Map<string, string>(
      CATEGORIES.map((category) => [category.key, category.side]),
    )
    const differing = createInitialAccounts()
      .filter((account) => account.side !== sideByCategory.get(account.category))
      .map(({ name, side }) => ({ name, side }))
    expect(differing).toEqual([
      { name: '貸倒引当金', side: 'credit' },
      { name: '減価償却累計額', side: 'credit' },
      { name: '売上値引', side: 'debit' },
      { name: '売上戻し', side: 'debit' },
      { name: '仕入値引', side: 'credit' },
      { name: '仕入戻し', side: 'credit' },
      { name: '期末商品棚卸高', side: 'credit' },
      { name: '期末製品棚卸高', side: 'credit' },
    ])
  })

  it('消費税の科目も入っている', () => {
    const names = createInitialAccounts().map((account) => account.name)
    expect(names).toEqual(expect.arrayContaining(['仮払消費税等', '未払消費税等', '仮受消費税等']))
  })

  it('名前が重ならず、30文字以内', () => {
    const names = createInitialAccounts().map((account) => account.name)
    expect(new Set(names).size).toBe(names.length)
    for (const name of names) {
      expect(name.length, name).toBeGreaterThan(0)
      expect([...name].length, name).toBeLessThanOrEqual(30)
    }
  })

  it('KANA が半角の英大文字と数字だけ', () => {
    for (const account of createInitialAccounts()) {
      expect(account.kana, account.name).toMatch(/^[A-Z0-9]+$/)
    }
  })

  it('visible はすべて真、subAccounts はすべて空', () => {
    for (const account of createInitialAccounts()) {
      expect(account.visible, account.id).toBe(true)
      expect(account.subAccounts, account.id).toEqual([])
    }
  })

  it('戻り値を書き換えても、次に呼んだ結果が変わらない', () => {
    const before = createInitialAccounts()
    const mutated = createInitialAccounts()

    mutated[0].name = '書き換えた名前'
    mutated[0].subAccounts.push({ id: 's_000000000000', name: '架空の補助', kana: 'KAKUU', visible: true })
    mutated[1].visible = false
    mutated.pop()
    mutated.push({ ...mutated[0], id: 'a_000000000000' })

    const after = createInitialAccounts()
    expect(after).toEqual(before)
    expect(after).not.toBe(mutated)
    expect(after[0]).not.toBe(mutated[0])
    expect(after[0].subAccounts).not.toBe(mutated[0].subAccounts)
  })

  it('呼ぶたびに、別の配列・別の科目・別の subAccounts を返す', () => {
    const first = createInitialAccounts()
    const second = createInitialAccounts()
    expect(second).not.toBe(first)
    first.forEach((account, index) => {
      expect(second[index]).not.toBe(account)
      expect(second[index].subAccounts).not.toBe(account.subAccounts)
    })
  })
})

// Issue 旧#64「収入の3つの欄」。新しく作る帳簿の「雑収入」は、確定申告の欄を「その他の収入」にする。
describe('雑収入の確定申告の欄', () => {
  it('新しく作る帳簿の雑収入（k_099）は「その他の収入」（otherIncome）', () => {
    expect(findById(createInitialAccounts(), 'k_099')).toMatchObject({ name: '雑収入', formLine: 'otherIncome' })
  })

  it('初めから入っている勘定科目で「家事消費」「その他の収入」を選ぶのは、雑収入だけ', () => {
    const accounts = createInitialAccounts()
    expect(accounts.filter((account) => account.formLine === 'homeConsumption' || account.formLine === 'otherIncome').map((account) => account.name)).toEqual(['雑収入'])
  })
})
