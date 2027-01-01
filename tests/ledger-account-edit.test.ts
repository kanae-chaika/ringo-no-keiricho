import { describe, expect, it } from 'vitest'
import { MAX_AMOUNT, createOfficeFile, createYearFile } from '@core/io'
import {
  canHaveSubAccounts,
  canRenameAccount,
  collectAccountUsage,
  deleteRejection,
  editAccounts,
  hideRejection,
  newNameRejection,
  openingWithoutSubAccount,
} from '@core/ledger'
import type { AccountEditContext, AccountEditResult, AccountLists, AccountOperation, AccountUsage } from '@core/ledger'
import type { OfficeFile, YearAccount, YearFile } from '@core/model'

// 勘定科目・補助科目を足す・変える・消すときの決まり（勘定科目の初期データ.md 5章・7章・8章、保存形式.md 3.1・4.2）。
// store を通した結果（保存・履歴・取り消し）は tests/app/ledger-accounts.test.ts で確かめ、ここでは断る理由と、変えたあとの一覧を確かめる。

const NOW = '2026-01-05T10:00:00+09:00'
const DEVICE_ID = 'd_aaaaaaaaaaaa'
const NEW_ACCOUNT_ID = 'a_aaaaaaaaaaa1'
const NEW_SUB_ID = 's_aaaaaaaaaaa1'

function createBooks(): { office: OfficeFile; year: YearFile } {
  const office = createOfficeFile({ year: 2026, name: '架空の事業所', deviceId: DEVICE_ID, now: NOW, random: () => 0.5 })
  return { office, year: createYearFile({ office, year: 2026, filing: 'blue', deviceId: DEVICE_ID, now: NOW }) }
}

function listsOf(books: { office: OfficeFile; year: YearFile }): AccountLists {
  return { office: books.office.accounts, year: books.year.accounts }
}

const NO_IDS = { accounts: new Set<string>(), subAccounts: new Set<string>() }

const NO_USAGE: AccountUsage = { vouchers: NO_IDS, bookmarks: NO_IDS, cards: NO_IDS, allocations: NO_IDS, assets: NO_IDS }

function contextOf(usage: AccountUsage = NO_USAGE): AccountEditContext {
  return { usage, newId: (kind) => (kind === 'account' ? NEW_ACCOUNT_ID : NEW_SUB_ID) }
}

function idOf(lists: AccountLists, name: string): string {
  const found = lists.year.filter((account) => account.name === name)
  if (found.length !== 1) throw new Error(`「${name}」が${found.length}個ある（1個のはず）`)
  return found[0].id
}

function expectOk(result: AccountEditResult): AccountLists {
  if (!result.ok) throw new Error(`断られた: ${result.reason}`)
  return result
}

function reasonOf(result: AccountEditResult): string {
  if (result.ok) throw new Error('断られなかった')
  return result.reason
}

function edit(lists: AccountLists, operation: AccountOperation, usage?: AccountUsage): AccountEditResult {
  return editAccounts(lists, operation, contextOf(usage))
}

// 普通預金に補助科目「A銀行」（開始残高 800）を足した一覧
function withBankA(lists: AccountLists): AccountLists {
  return expectOk(edit(lists, { type: 'addSubAccount', accountId: idOf(lists, '普通預金'), name: 'A銀行', kana: 'AGINKOU', opening: 800 }))
}

describe('勘定科目・補助科目の移動範囲', () => {
  it('事業所と年度で位置が異なるときも同じIDの前へ移し、事業所だけの科目を残す', () => {
    const base = listsOf(createBooks())
    const added = expectOk(edit(base, { type: 'addAccount', category: 'cash', name: '架空の積立', kana: '', opening: 0, formLine: null }))
    const lists = { office: added.office, year: base.year }
    const id = idOf(lists, '現金')
    const targetId = idOf(lists, '小口現金')
    const officeOnly = added.office.find((account) => account.id === NEW_ACCOUNT_ID)
    if (officeOnly === undefined) throw new Error('事業所の科目が追加されていない')
    const office = added.office.filter(({ id }) => id !== NEW_ACCOUNT_ID)
    const sourceIndex = office.findIndex(({ id: accountId }) => accountId === id)
    office.splice(sourceIndex + 1, 0, officeOnly)
    const result = expectOk(edit({ ...lists, office }, { type: 'move', accountId: null, id: targetId, targetId: id, position: 'before' }))

    const ids = [id, targetId, officeOnly.id]
    expect(result.office.map(({ id }) => id).filter((id) => ids.includes(id))).toEqual([targetId, id, officeOnly.id])
    expect(result.year.map(({ id }) => id).filter((id) => ids.includes(id))).toEqual([targetId, id])
  })

  it('区分の違う勘定科目を移動先に指定しても両方の一覧が変わらない', () => {
    const lists = listsOf(createBooks())
    const result = edit(lists, { type: 'move', accountId: null, id: idOf(lists, '現金'), targetId: idOf(lists, '売上高'), position: 'after' })

    if (result.ok) expect({ office: result.office, year: result.year }).toEqual(lists)
  })

  it.each([
    ['移動元', '架空の積立', '現金', 'before'],
    ['移動先', '現金', '架空の積立', 'after'],
  ] as const)('%sが事業所に無くても、年度の勘定科目を移動できる', (_missing, source, target, position) => {
    const base = listsOf(createBooks())
    const added = expectOk(edit(base, { type: 'addAccount', category: 'cash', name: '架空の積立', kana: '', opening: 500, formLine: null }))
    const lists = { office: base.office, year: added.year }
    const cash = idOf(lists, '現金')
    const savings = idOf(lists, '架空の積立')
    const otherCashIds = lists.year.filter(({ category, id }) => category === 'cash' && id !== cash && id !== savings).map(({ id }) => id)

    const result = expectOk(edit(lists, {
      type: 'move', accountId: null, id: idOf(lists, source), targetId: idOf(lists, target), position,
    }))

    const expected = position === 'before' ? [savings, cash, ...otherCashIds] : [...otherCashIds, savings, cash]
    expect(result.year.filter(({ category }) => category === 'cash').map(({ id }) => id)).toEqual(expected)
    expect(result.office).toEqual(base.office)
  })

  it('事業所に無い補助科目を、同じ親の中で開始残高ごと移動できる', () => {
    const base = withBankA(listsOf(createBooks()))
    const accountId = idOf(base, '普通預金')
    const bankB = 's_aaaaaaaaaaa2'
    const added = expectOk(editAccounts(base, { type: 'addSubAccount', accountId, name: 'B銀行', kana: 'BGINKOU', opening: 200 }, {
      ...contextOf(), newId: () => bankB,
    }))
    const lists = { office: base.office, year: added.year }

    const result = expectOk(edit(lists, {
      type: 'move', accountId, id: bankB, targetId: NEW_SUB_ID, position: 'before',
    }))

    expect(result.year.find(({ id }) => id === accountId)?.subAccounts).toMatchObject([
      { id: bankB, name: 'B銀行', opening: 200 },
      { id: NEW_SUB_ID, name: 'A銀行', opening: 800 },
    ])
    expect(result.office).toEqual(base.office)
  })
})

describe('勘定科目の追加の決まり', () => {
  const lists = listsOf(createBooks())
  const base = { type: 'addAccount', category: 'cash', name: 'ネット銀行', kana: 'NETTO', opening: 0, formLine: null } as const

  it.each([
    ['名前が空', { ...base, name: '' }, 'emptyName'],
    ['名前が空白だけ', { ...base, name: '　 ' }, 'emptyName'],
    ['名前が31文字', { ...base, name: 'あ'.repeat(31) }, 'nameTooLong'],
    ['名前がほかの区分の勘定科目と同じ', { ...base, name: '売上高' }, 'duplicateName'],
    ['KANA に全角の文字がある', { ...base, kana: 'ＮＥＴＴＯ' }, 'invalidKana'],
    ['KANA に記号がある', { ...base, kana: 'NET-TO' }, 'invalidKana'],
    ['開始残高が整数でない', { ...base, opening: 1.5 }, 'invalidOpening'],
    ['開始残高が上限より大きい', { ...base, opening: MAX_AMOUNT + 1 }, 'invalidOpening'],
    ['開始残高がマイナスの上限より小さい', { ...base, opening: -MAX_AMOUNT - 1 }, 'invalidOpening'],
    ['貸借対照表の区分に確定申告の欄を付ける', { ...base, formLine: 'blank' }, 'formLineMismatch'],
    ['損益の区分に確定申告の欄を付けない', { ...base, category: 'sga', formLine: null }, 'formLineMismatch'],
    ['損益の区分に開始残高を入れる', { ...base, category: 'sga', formLine: 'blank', opening: 100 }, 'openingOnIncomeStatement'],
    ['純資産の部に足す', { ...base, category: 'equity' }, 'categoryNotAddable'],
    ['その他に足す', { ...base, category: 'other', formLine: 'blank' }, 'categoryNotAddable'],
  ] as const)('%sと断る', (_label, operation, reason) => {
    expect(reasonOf(edit(lists, operation))).toBe(reason)
  })

  it('KANA は空でもよく、重なってもよい。開始残高はマイナスでもよい', () => {
    expect(edit(lists, { ...base, kana: '' }).ok).toBe(true)
    expect(edit(lists, { ...base, kana: 'GENKIN', opening: -5000 }).ok).toBe(true)
  })

  it('区分の勘定科目が1つも無いときは、前の区分の最後の次に入る', () => {
    // 繰延資産（開業費だけ）を空にしてから足す
    const emptied = {
      office: lists.office.filter((account) => account.name !== '開業費'),
      year: lists.year.filter((account) => account.name !== '開業費'),
    }

    const result = expectOk(edit(emptied, { ...base, category: 'deferred', name: '架空の創立費' }))

    const names = result.year.map((account) => account.name)
    expect(names.indexOf('架空の創立費')).toBe(names.indexOf('長期前払費用') + 1)
    expect(names[names.indexOf('架空の創立費') + 1]).toBe('支払手形')
    expect(result.office.map((account) => account.name)).toEqual(names)
  })

  it('渡した一覧は書き換えない', () => {
    const before = JSON.stringify(lists)

    edit(lists, base)

    expect(JSON.stringify(lists)).toBe(before)
  })
})

describe('補助科目の追加と、開始残高', () => {
  it('損益の勘定科目にも補助科目を足せる。開始残高のある補助科目は足せない', () => {
    const lists = listsOf(createBooks())
    const supplies = idOf(lists, '消耗品費')

    expect(edit(lists, { type: 'addSubAccount', accountId: supplies, name: '架空の文具', kana: 'BUNGU', opening: 0 }).ok).toBe(true)
    expect(reasonOf(edit(lists, { type: 'addSubAccount', accountId: supplies, name: '架空の文具', kana: 'BUNGU', opening: 100 }))).toBe('openingOnIncomeStatement')
  })

  it('補助科目の名前は、ほかの勘定科目の補助科目とは重なってよい', () => {
    const lists = withBankA(listsOf(createBooks()))

    expect(edit(lists, { type: 'addSubAccount', accountId: idOf(lists, '定期預金'), name: 'A銀行', kana: 'AGINKOU', opening: 0 }).ok).toBe(true)
  })

  // 補助科目の開始残高を足し・変えても勘定科目の開始残高は動かないので、範囲を見るのは補助科目の額だけ（Issue 旧#27）
  it('補助科目の開始残高は、その額が範囲を超えるときだけ断る。勘定科目の開始残高が上限でも、補助科目を足し・変えられる', () => {
    const lists = withBankA(listsOf(createBooks()))
    const deposit = idOf(lists, '普通預金')
    const full = expectOk(edit(lists, { type: 'setOpening', id: deposit, opening: MAX_AMOUNT }))

    expect(reasonOf(edit(full, { type: 'addSubAccount', accountId: deposit, name: 'B銀行', kana: '', opening: MAX_AMOUNT + 1 }))).toBe('invalidOpening')
    expect(reasonOf(edit(full, { type: 'setOpening', id: NEW_SUB_ID, opening: -MAX_AMOUNT - 1 }))).toBe('invalidOpening')

    const added = expectOk(edit(full, { type: 'addSubAccount', accountId: deposit, name: 'B銀行', kana: '', opening: MAX_AMOUNT }))
    const changed = expectOk(edit(full, { type: 'setOpening', id: NEW_SUB_ID, opening: 801 }))
    expect(added.year.find((account) => account.id === deposit)?.opening).toBe(MAX_AMOUNT)
    expect(changed.year.find((account) => account.id === deposit)?.opening).toBe(MAX_AMOUNT)
  })

  it('勘定科目の開始残高だけを変えると、補助科目の開始残高は変わらず、office.json の一覧は渡したものをそのまま返す', () => {
    const lists = withBankA(listsOf(createBooks()))
    const deposit = idOf(lists, '普通預金')

    const result = expectOk(edit(lists, { type: 'setOpening', id: deposit, opening: 1000 }))

    expect(result.year.find((account) => account.id === deposit)).toMatchObject({ opening: 1000, subAccounts: [{ opening: 800 }] })
    expect(result.office).toBe(lists.office)
  })

  it('KANA・開始残高を今と同じ値にしたときは、渡された一覧をそのまま返す（帳簿を置き換えない）', () => {
    const lists = withBankA(listsOf(createBooks()))
    const deposit = idOf(lists, '普通預金')

    for (const operation of [
      { type: 'setKana', id: deposit, kana: 'FUTSUUYOKIN' },
      { type: 'setKana', id: NEW_SUB_ID, kana: 'AGINKOU' },
      // 補助科目を足しても勘定科目の開始残高は変わらないので、普通預金は0のまま
      { type: 'setOpening', id: deposit, opening: 0 },
      { type: 'setOpening', id: NEW_SUB_ID, opening: 800 },
      { type: 'rename', id: NEW_SUB_ID, name: 'A銀行' },
    ] as const) {
      const result = expectOk(edit(lists, operation))
      expect(result.office).toBe(lists.office)
      expect(result.year).toBe(lists.year)
    }
  })

  it('補助科目を付けられないのは元入金だけ', () => {
    const { year } = createBooks()

    expect(year.accounts.filter((account) => !canHaveSubAccounts(account)).map((account) => account.name)).toEqual(['元入金'])
  })
})

// 補助科目の開始残高を足す・変える・消しても、勘定科目の開始残高は変わらない。動くのは「（補助科目なし）」の分だけ（Issue 旧#27、保存形式.md 4.2）
describe('補助科目の開始残高と、勘定科目の開始残高', () => {
  const B_SUB_ID = 's_aaaaaaaaaaa2'

  // 普通預金の開始残高が 100,000 の一覧
  function withDeposit(): AccountLists {
    const lists = listsOf(createBooks())
    return expectOk(edit(lists, { type: 'setOpening', id: idOf(lists, '普通預金'), opening: 100000 }))
  }

  function depositOf(lists: AccountLists): YearAccount {
    const found = lists.year.find((account) => account.name === '普通預金')
    if (found === undefined) throw new Error('普通預金が無い')
    return found
  }

  function addBank(lists: AccountLists, name: string, opening: number, id: string): AccountLists {
    const result = editAccounts(lists, { type: 'addSubAccount', accountId: idOf(lists, '普通預金'), name, kana: '', opening }, { usage: NO_USAGE, newId: () => id })
    return expectOk(result)
  }

  it('補助科目を足しても、勘定科目の開始残高は変わらない', () => {
    const added = addBank(withDeposit(), 'A銀行', 70000, NEW_SUB_ID)

    expect(depositOf(added)).toMatchObject({ opening: 100000, subAccounts: [{ id: NEW_SUB_ID, opening: 70000 }] })
    expect(openingWithoutSubAccount(depositOf(added))).toBe(30000)
  })

  it('補助科目の開始残高を変えても、勘定科目の開始残高は変わらない', () => {
    const added = addBank(withDeposit(), 'A銀行', 70000, NEW_SUB_ID)

    const changed = expectOk(edit(added, { type: 'setOpening', id: NEW_SUB_ID, opening: 90000 }))

    expect(depositOf(changed)).toMatchObject({ opening: 100000, subAccounts: [{ id: NEW_SUB_ID, opening: 90000 }] })
    expect(openingWithoutSubAccount(depositOf(changed))).toBe(10000)
  })

  it('開始残高のある補助科目を消しても、勘定科目の開始残高は変わらない', () => {
    // 足したときの動きに頼らないよう、勘定科目の開始残高を直接 100,000 にしてから消す
    const added = addBank(withDeposit(), 'A銀行', 70000, NEW_SUB_ID)
    const reset = expectOk(edit(added, { type: 'setOpening', id: idOf(added, '普通預金'), opening: 100000 }))

    const deleted = expectOk(edit(reset, { type: 'delete', id: NEW_SUB_ID }))

    expect(depositOf(deleted)).toMatchObject({ opening: 100000, subAccounts: [] })
    expect(deleted.office.find((account) => account.name === '普通預金')?.subAccounts).toEqual([])
  })

  // 保存や入力は止めない
  it('補助科目の合計が勘定科目の開始残高を超える足し方・変え方も断らない。超えた分は「（補助科目なし）」のマイナスになる', () => {
    const first = addBank(withDeposit(), 'A銀行', 70000, NEW_SUB_ID)

    const over = addBank(first, 'B銀行', 50000, B_SUB_ID)
    expect(depositOf(over).opening).toBe(100000)
    expect(openingWithoutSubAccount(depositOf(over))).toBe(-20000)

    const changed = expectOk(edit(first, { type: 'setOpening', id: NEW_SUB_ID, opening: 130000 }))
    expect(depositOf(changed).opening).toBe(100000)
    expect(openingWithoutSubAccount(depositOf(changed))).toBe(-30000)
  })
})

// 「表示」が外れたまま開始残高が入ると、試算表の合計にだけ入って行が出ない（Issue 旧#82、要件定義.md 5.8）
describe('0円でない開始残高が入ったときの「表示」', () => {
  // 普通預金と、その補助科目「A銀行」（開始残高0円）の「表示」を外した一覧
  function hiddenDeposit(): AccountLists {
    const lists = listsOf(createBooks())
    const deposit = idOf(lists, '普通預金')
    const added = expectOk(edit(lists, { type: 'addSubAccount', accountId: deposit, name: 'A銀行', kana: '', opening: 0 }))
    const hiddenSub = expectOk(edit(added, { type: 'setVisible', id: NEW_SUB_ID, isVisible: false }))
    return expectOk(edit(hiddenSub, { type: 'setVisible', id: deposit, isVisible: false }))
  }

  // 両方の一覧の、普通預金と補助科目（足した順）の「表示」
  function visibilityOf(lists: AccountLists): { account: boolean; subs: boolean[] }[] {
    return [lists.office, lists.year].map((accounts) => {
      const found = accounts.find((account) => account.name === '普通預金')
      if (found === undefined) throw new Error('普通預金が無い')
      return { account: found.visible, subs: found.subAccounts.map((sub) => sub.visible) }
    })
  }

  it('勘定科目に入れると、両方の一覧で、その勘定科目だけに付く', () => {
    const lists = hiddenDeposit()

    const result = expectOk(edit(lists, { type: 'setOpening', id: idOf(lists, '普通預金'), opening: 1000 }))

    expect(visibilityOf(result)).toEqual([
      { account: true, subs: [false] },
      { account: true, subs: [false] },
    ])
    expect(result.year.find((account) => account.name === '普通預金')?.opening).toBe(1000)
  })

  it.each([1000, -1000])('補助科目に %i 円を入れると、両方の一覧で、補助科目とその勘定科目に付く', (opening) => {
    const result = expectOk(edit(hiddenDeposit(), { type: 'setOpening', id: NEW_SUB_ID, opening }))

    expect(visibilityOf(result)).toEqual([
      { account: true, subs: [true] },
      { account: true, subs: [true] },
    ])
  })

  it('開始残高のある補助科目を足すと、その勘定科目に付く。0円の補助科目を足しても付かない', () => {
    const lists = hiddenDeposit()
    const add = (opening: number): AccountLists =>
      expectOk(editAccounts(lists, { type: 'addSubAccount', accountId: idOf(lists, '普通預金'), name: 'B銀行', kana: '', opening }, { usage: NO_USAGE, newId: () => 's_aaaaaaaaaaa2' }))

    expect(visibilityOf(add(500))[1]).toEqual({ account: true, subs: [false, true] })
    expect(visibilityOf(add(0))[1]).toEqual({ account: false, subs: [false, true] })
  })

  it('0円に戻しても、「表示」は変わらない', () => {
    const lists = hiddenDeposit()
    const entered = expectOk(edit(lists, { type: 'setOpening', id: NEW_SUB_ID, opening: 1000 }))

    const cleared = expectOk(edit(entered, { type: 'setOpening', id: NEW_SUB_ID, opening: 0 }))

    expect(visibilityOf(cleared)).toEqual(visibilityOf(entered))
  })
})

describe('名前・KANA・確定申告の欄の決まり', () => {
  it('名前を今と同じ名前にするのは断らない。ほかの勘定科目と同じ名前は断る', () => {
    const lists = listsOf(createBooks())
    const cash = idOf(lists, '現金')

    // 今と同じ名前は断らず、渡された一覧をそのまま返す（帳簿を置き換えない）
    const same = expectOk(edit(lists, { type: 'rename', id: cash, name: '現金' }))
    expect(same.office).toBe(lists.office)
    expect(same.year).toBe(lists.year)
    expect(reasonOf(edit(lists, { type: 'rename', id: cash, name: '小口現金' }))).toBe('duplicateName')
    expect(reasonOf(edit(lists, { type: 'rename', id: cash, name: '' }))).toBe('emptyName')
  })

  it('補助科目の名前と KANA を変えると、両方の一覧の補助科目が変わる。同じ勘定科目の中で重なる名前は断る', () => {
    const withA = withBankA(listsOf(createBooks()))
    const deposit = idOf(withA, '普通預金')
    const lists = expectOk(editAccounts(withA, { type: 'addSubAccount', accountId: deposit, name: 'B銀行', kana: 'BGINKOU', opening: 0 }, { ...contextOf(), newId: () => 's_aaaaaaaaaaa2' }))

    const renamed = expectOk(edit(lists, { type: 'rename', id: NEW_SUB_ID, name: '架空の銀行' }))
    const result = expectOk(edit(renamed, { type: 'setKana', id: NEW_SUB_ID, kana: 'KAKUU' }))

    expect(result.year.find((account) => account.id === deposit)?.subAccounts[0]).toEqual({ id: NEW_SUB_ID, name: '架空の銀行', kana: 'KAKUU', visible: true, opening: 800 })
    expect(result.office.find((account) => account.id === deposit)?.subAccounts[0]).toEqual({ id: NEW_SUB_ID, name: '架空の銀行', kana: 'KAKUU', visible: true })
    expect(reasonOf(edit(lists, { type: 'rename', id: NEW_SUB_ID, name: 'B銀行' }))).toBe('duplicateName')
  })

  it('事業主貸の名前は変えられないが、その補助科目の名前は変えられる', () => {
    const lists = listsOf(createBooks())
    const ownerDraw = idOf(lists, '事業主貸')
    const withSub = expectOk(edit(lists, { type: 'addSubAccount', accountId: ownerDraw, name: '架空の生活費', kana: 'SEIKATSU', opening: 0 }))

    expect(reasonOf(edit(withSub, { type: 'rename', id: ownerDraw, name: '架空の貸' }))).toBe('fixedName')
    expect(edit(withSub, { type: 'rename', id: NEW_SUB_ID, name: '架空の家計' }).ok).toBe(true)
  })

  it('KANA が半角の英字と数字でなければ断る', () => {
    const lists = listsOf(createBooks())

    expect(reasonOf(edit(lists, { type: 'setKana', id: idOf(lists, '現金'), kana: 'げんきん' }))).toBe('invalidKana')
  })

  it('貸借対照表の勘定科目には、確定申告の欄を付けられない', () => {
    const lists = listsOf(createBooks())

    expect(reasonOf(edit(lists, { type: 'setFormLine', accountId: idOf(lists, '現金'), formLine: 'misc' }))).toBe('formLineMismatch')
  })

  it('一覧に無い ID を渡すのはプログラムの誤りなので、例外にする', () => {
    const lists = listsOf(createBooks())

    expect(() => edit(lists, { type: 'rename', id: 'a_zzzzzzzzzzzz', name: '架空' })).toThrow()
  })
})

// 名前の先頭が式の記号なら、名前が空のときと同じく断る（勘定科目の初期データ.md・要件定義.md 5.8、Issue 旧#35）。
// 帳簿にある名前は変えず、その名前を次に修正するときに断る。
describe('名前の先頭の式の記号', () => {
  const SYMBOL_NAMES = [
    ['=', '=架空の科目'],
    ['+', '+架空の科目'],
    ['-', '-架空の科目'],
    ['＝', '＝架空の科目'],
    ['＋', '＋架空の科目'],
    ['－', '－架空の科目'],
    ['−', '−架空の科目'],
  ] as const
  const ALLOWED_NAMES = [
    ['先頭の @', '@架空'],
    ['2文字目の -', '架-空の科目'],
    ['2文字目より後の +', '架空+科目'],
    ['2文字目より後の −', '架空−科目'],
  ] as const

  // 現金の名前と、普通預金の補助科目「A銀行」の名前を、先頭が記号の名前にした一覧（前からある帳簿の名前）
  function withSymbolNames(lists: AccountLists, accountName: string, subName: string): AccountLists {
    const cash = idOf(lists, '現金')
    const renameAccount = <T extends { id: string; name: string; subAccounts: readonly { id: string; name: string }[] }>(account: T): T => ({
      ...account,
      name: account.id === cash ? accountName : account.name,
      subAccounts: account.subAccounts.map((sub) => (sub.id === NEW_SUB_ID ? { ...sub, name: subName } : sub)),
    })
    return { office: lists.office.map(renameAccount), year: lists.year.map(renameAccount) }
  }

  it.each(SYMBOL_NAMES)('勘定科目を足すとき、名前の先頭が「%s」なら断る', (_symbol, name) => {
    const lists = listsOf(createBooks())

    expect(reasonOf(edit(lists, { type: 'addAccount', category: 'cash', name, kana: 'KAKUU', opening: 0, formLine: null }))).toBe('leadingFormulaSymbol')
  })

  it.each(SYMBOL_NAMES)('勘定科目の名前を変えるとき、名前の先頭が「%s」なら断る', (_symbol, name) => {
    const lists = listsOf(createBooks())

    expect(reasonOf(edit(lists, { type: 'rename', id: idOf(lists, '現金'), name }))).toBe('leadingFormulaSymbol')
  })

  it.each(SYMBOL_NAMES)('補助科目を足すとき、名前の先頭が「%s」なら断る', (_symbol, name) => {
    const lists = listsOf(createBooks())

    expect(reasonOf(edit(lists, { type: 'addSubAccount', accountId: idOf(lists, '普通預金'), name, kana: 'KAKUU', opening: 0 }))).toBe('leadingFormulaSymbol')
  })

  it.each(SYMBOL_NAMES)('補助科目の名前を変えるとき、名前の先頭が「%s」なら断る', (_symbol, name) => {
    const lists = withBankA(listsOf(createBooks()))

    expect(reasonOf(edit(lists, { type: 'rename', id: NEW_SUB_ID, name }))).toBe('leadingFormulaSymbol')
  })

  it.each(ALLOWED_NAMES)('%sの名前は、勘定科目・補助科目のどちらでも足せて、名前も変えられる', (_label, name) => {
    const lists = withBankA(listsOf(createBooks()))

    expect(edit(lists, { type: 'addAccount', category: 'cash', name, kana: 'KAKUU', opening: 0, formLine: null }).ok).toBe(true)
    expect(edit(lists, { type: 'rename', id: idOf(lists, '現金'), name }).ok).toBe(true)
    expect(edit(lists, { type: 'addSubAccount', accountId: idOf(lists, '当座預金'), name, kana: 'KAKUU', opening: 0 }).ok).toBe(true)
    expect(edit(lists, { type: 'rename', id: NEW_SUB_ID, name }).ok).toBe(true)
  })

  it('名前が空は、記号より先に見る。記号は、長すぎる・重なるより先に見る', () => {
    const lists = listsOf(createBooks())
    const cash = idOf(lists, '現金')

    expect(reasonOf(edit(lists, { type: 'rename', id: cash, name: '' }))).toBe('emptyName')
    expect(reasonOf(edit(lists, { type: 'rename', id: cash, name: `-${'あ'.repeat(30)}` }))).toBe('leadingFormulaSymbol')
  })

  it('帳簿にある記号の名前を、同じ名前のまま確定するのは断らず、渡された一覧をそのまま返す', () => {
    const lists = withSymbolNames(withBankA(listsOf(createBooks())), '+架空の科目', '＝架空の銀行')
    const cash = idOf(lists, '+架空の科目')

    const sameAccount = expectOk(edit(lists, { type: 'rename', id: cash, name: '+架空の科目' }))
    const sameSub = expectOk(edit(lists, { type: 'rename', id: NEW_SUB_ID, name: '＝架空の銀行' }))

    expect(sameAccount.office).toBe(lists.office)
    expect(sameAccount.year).toBe(lists.year)
    expect(sameSub.office).toBe(lists.office)
    expect(sameSub.year).toBe(lists.year)
  })

  it('帳簿にある記号の名前は、ほかの操作（KANA・開始残高）では断らず、名前は変わらない', () => {
    const lists = withSymbolNames(withBankA(listsOf(createBooks())), '+架空の科目', '＝架空の銀行')
    const cash = idOf(lists, '+架空の科目')

    const result = expectOk(edit(lists, { type: 'setKana', id: cash, kana: 'KAKUU' }))
    const subResult = expectOk(edit(lists, { type: 'setOpening', id: NEW_SUB_ID, opening: 900 }))

    expect(result.year.find((account) => account.id === cash)?.name).toBe('+架空の科目')
    expect(subResult.year.find((account) => account.id === idOf(lists, '普通預金'))?.subAccounts[0].name).toBe('＝架空の銀行')
  })

  it('帳簿にある記号の名前を、別の記号の名前に変えるのは断り、記号の無い名前には変えられる', () => {
    const lists = withSymbolNames(withBankA(listsOf(createBooks())), '+架空の科目', '＝架空の銀行')
    const cash = idOf(lists, '+架空の科目')

    expect(reasonOf(edit(lists, { type: 'rename', id: cash, name: '+架空の科目2' }))).toBe('leadingFormulaSymbol')
    expect(reasonOf(edit(lists, { type: 'rename', id: NEW_SUB_ID, name: '＝架空の銀行2' }))).toBe('leadingFormulaSymbol')
    expect(edit(lists, { type: 'rename', id: cash, name: '架空の科目' }).ok).toBe(true)
  })
})

// 勘定科目の変更は office.json と年度のファイルへ別々に保存するので、片方だけ保存されると、名前が食い違う。
// どちらのファイルも、名前が重なると読み込みの検査（core/io/validateAccounts.ts）に落ちる。
describe('office.json と年度のファイルで名前が食い違っているときの、名前の重なり', () => {
  // 年度のファイルだけ「現金」を「手元現金」に変えてあり、office.json の普通預金にだけ補助科目「B銀行」がある一覧
  function mismatchedLists(): AccountLists {
    const lists = withBankA(listsOf(createBooks()))
    const cash = idOf(lists, '現金')
    const deposit = idOf(lists, '普通預金')
    return {
      office: lists.office.map((account) =>
        account.id === deposit ? { ...account, subAccounts: [...account.subAccounts, { id: 's_aaaaaaaaaaa2', name: 'B銀行', kana: 'BGINKOU', visible: true }] } : account,
      ),
      year: lists.year.map((account) => (account.id === cash ? { ...account, name: '手元現金' } : account)),
    }
  }

  it.each(['現金', '手元現金'])('どちらかの一覧にある名前「%s」の勘定科目は足せず、ほかの勘定科目をその名前にも変えられない', (name) => {
    const lists = mismatchedLists()

    expect(reasonOf(edit(lists, { type: 'addAccount', category: 'cash', name, kana: '', opening: 0, formLine: null }))).toBe('duplicateName')
    expect(reasonOf(edit(lists, { type: 'rename', id: idOf(lists, '小口現金'), name }))).toBe('duplicateName')
  })

  it('同じ ID の勘定科目を、office.json の側の名前に変えるのは断らず、両方の一覧が同じ名前になる', () => {
    const lists = mismatchedLists()
    const cash = idOf(lists, '手元現金')

    const result = expectOk(edit(lists, { type: 'rename', id: cash, name: '現金' }))

    expect(result.year.find((account) => account.id === cash)?.name).toBe('現金')
    expect(result.office.find((account) => account.id === cash)?.name).toBe('現金')
  })

  it('office.json の同じ勘定科目にだけある補助科目の名前は、足せず、ほかの補助科目をその名前にも変えられない。ほかの勘定科目の補助科目には足せる', () => {
    const lists = mismatchedLists()
    const deposit = idOf(lists, '普通預金')

    expect(reasonOf(edit(lists, { type: 'addSubAccount', accountId: deposit, name: 'B銀行', kana: '', opening: 0 }))).toBe('duplicateName')
    expect(reasonOf(edit(lists, { type: 'rename', id: NEW_SUB_ID, name: 'B銀行' }))).toBe('duplicateName')
    expect(edit(lists, { type: 'addSubAccount', accountId: idOf(lists, '定期預金'), name: 'B銀行', kana: '', opening: 0 }).ok).toBe(true)
  })
})

describe('「表示」と削除の決まり', () => {
  it('「表示」を外した勘定科目を、付け直すのは断らない（仕訳で使っていても）', () => {
    const books = createBooks()
    const lists = listsOf(books)
    const cash = idOf(lists, '現金')
    const usage: AccountUsage = { ...NO_USAGE, vouchers: { accounts: new Set([cash]), subAccounts: new Set() } }

    expect(reasonOf(edit(lists, { type: 'setVisible', id: cash, isVisible: false }, usage))).toBe('usedInVouchers')
    expect(edit(lists, { type: 'setVisible', id: cash, isVisible: true }, usage).ok).toBe(true)
  })

  it('補助科目を仕訳で使っていると、その補助科目も、その勘定科目も「表示」を外せず、削除もできない', () => {
    const lists = withBankA(listsOf(createBooks()))
    const deposit = idOf(lists, '普通預金')
    const usage: AccountUsage = { ...NO_USAGE, vouchers: { accounts: new Set(), subAccounts: new Set([NEW_SUB_ID]) } }

    expect(hideRejection(lists, NEW_SUB_ID, usage)).toBe('usedInVouchers')
    expect(hideRejection(lists, deposit, usage)).toBe('usedInVouchers')
    expect(reasonOf(edit(lists, { type: 'delete', id: NEW_SUB_ID }, usage))).toBe('usedInVouchers')
    expect(reasonOf(edit(lists, { type: 'delete', id: deposit }, usage))).toBe('usedInVouchers')
  })

  it('勘定科目だけを仕訳で使っているときは、その補助科目の「表示」は外せて、削除もできる', () => {
    const lists = expectOk(edit(withBankA(listsOf(createBooks())), { type: 'setOpening', id: NEW_SUB_ID, opening: 0 }))
    const usage: AccountUsage = { ...NO_USAGE, vouchers: { accounts: new Set([idOf(lists, '普通預金')]), subAccounts: new Set() } }

    expect(hideRejection(lists, NEW_SUB_ID, usage)).toBeNull()
    expect(edit(lists, { type: 'delete', id: NEW_SUB_ID }, usage).ok).toBe(true)
  })

  it('開始残高のある補助科目と、その勘定科目は「表示」を外せない。0円にすると外せる', () => {
    const lists = withBankA(listsOf(createBooks()))
    const deposit = idOf(lists, '普通預金')

    expect(hideRejection(lists, NEW_SUB_ID, NO_USAGE)).toBe('hasOpening')
    expect(hideRejection(lists, deposit, NO_USAGE)).toBe('hasOpening')
    expect(reasonOf(edit(lists, { type: 'setVisible', id: NEW_SUB_ID, isVisible: false }))).toBe('hasOpening')

    const cleared = expectOk(edit(lists, { type: 'setOpening', id: NEW_SUB_ID, opening: 0 }))
    expect(hideRejection(cleared, NEW_SUB_ID, NO_USAGE)).toBeNull()
    expect(hideRejection(cleared, deposit, NO_USAGE)).toBeNull()
  })

  it('役割のある勘定科目も、使っていなければ「表示」を外せる', () => {
    const lists = listsOf(createBooks())

    expect(hideRejection(lists, idOf(lists, '未払金'), NO_USAGE)).toBeNull()
    expect(hideRejection(lists, idOf(lists, '現金'), NO_USAGE)).toBeNull()
  })

  it.each([
    ['bookmarks', 'usedInBookmarks'],
    ['cards', 'usedInCards'],
    ['allocations', 'usedInAllocations'],
    ['assets', 'usedInAssets'],
  ] as const)('%s が指している勘定科目・補助科目は削除できず、理由は %s。補助科目が指されている勘定科目も削除できない。「表示」も外せない', (place, reason) => {
    const lists = withBankA(listsOf(createBooks()))
    const rent = idOf(lists, '地代家賃')
    const deposit = idOf(lists, '普通預金')
    const usage: AccountUsage = { ...NO_USAGE, [place]: { accounts: new Set([rent]), subAccounts: new Set([NEW_SUB_ID]) } }

    expect(reasonOf(edit(lists, { type: 'delete', id: rent }, usage))).toBe(reason)
    expect(reasonOf(edit(lists, { type: 'delete', id: NEW_SUB_ID }, usage))).toBe(reason)
    expect(reasonOf(edit(lists, { type: 'delete', id: deposit }, usage))).toBe(reason)
    // 画面のボタンが見る判定も、同じ理由を返す
    expect(deleteRejection(lists, rent, usage)).toBe(reason)
    expect(deleteRejection(lists, NEW_SUB_ID, usage)).toBe(reason)
    expect(deleteRejection(lists, deposit, usage)).toBe(reason)
    expect(reasonOf(edit(lists, { type: 'setVisible', id: rent, isVisible: false }, usage))).toBe(reason)
  })

  it('削除できない理由は、仕訳、ほかの場所、役割、最初から入っているか、の順に見る。あとから足して、どこからも指されていなければ null', () => {
    const lists = listsOf(createBooks())
    const cash = idOf(lists, '現金')
    const unpaid = idOf(lists, '未払金')
    const ids = { accounts: new Set([cash, unpaid]), subAccounts: new Set<string>() }
    const usage: AccountUsage = { ...NO_USAGE, vouchers: ids, bookmarks: ids }

    expect(deleteRejection(lists, unpaid, usage)).toBe('usedInVouchers')
    expect(deleteRejection(lists, unpaid, NO_USAGE)).toBe('hasRole')
    expect(deleteRejection(lists, cash, usage)).toBe('usedInVouchers')
    expect(deleteRejection(lists, cash, { ...NO_USAGE, bookmarks: ids, assets: ids })).toBe('usedInBookmarks')
    expect(deleteRejection(lists, cash, NO_USAGE)).toBe('isInitial')
    expect(reasonOf(edit(lists, { type: 'delete', id: cash }))).toBe('isInitial')

    const added = expectOk(edit(lists, { type: 'addAccount', category: 'cash', name: '架空の積立', kana: '', opening: 0, formLine: null }))
    expect(deleteRejection(added, idOf(added, '架空の積立'), NO_USAGE)).toBeNull()
  })

  it('名前を変えられないのは、事業主貸・事業主借・元入金だけ', () => {
    const { year } = createBooks()
    const fixed = year.accounts.filter((account) => !canRenameAccount(account)).map((account) => account.name)

    expect(fixed.sort()).toEqual(['事業主貸', '事業主借', '元入金'].sort())
  })

  it('帳簿から集めた使用箇所でも、同じ決まりで断る（ブックマークが指す勘定科目）', () => {
    const books = createBooks()
    const lists = listsOf(books)
    const rent = idOf(lists, '地代家賃')
    const office: OfficeFile = {
      ...books.office,
      bookmarks: [{ id: 'b_aaaaaaaaaaa1', name: '架空の家賃', lines: [{ debit: { accountId: rent, subAccountId: null, amount: null }, credit: null, text: '' }] }],
    }

    expect(reasonOf(edit(lists, { type: 'delete', id: rent }, collectAccountUsage(office, books.year)))).toBe('usedInBookmarks')
  })
})

// Issue 旧#72 の16。足す欄を離れたときに、帳簿を変えずに名前だけを調べる。
describe('これから足す名前の検査', () => {
  it('勘定科目の名前は、足すときと同じ理由で断る', () => {
    const lists = listsOf(createBooks())

    expect(newNameRejection(lists, null, 'ネット銀行')).toBeNull()
    expect(newNameRejection(lists, null, '')).toBe('emptyName')
    expect(newNameRejection(lists, null, '現金')).toBe('duplicateName')
    expect(newNameRejection(lists, null, '=ネット銀行')).toBe('leadingFormulaSymbol')
    expect(newNameRejection(lists, null, 'あ'.repeat(30))).toBeNull()
    expect(newNameRejection(lists, null, 'あ'.repeat(31))).toBe('nameTooLong')
  })

  it('補助科目の名前は、足す先の勘定科目の中だけで重なりを調べる', () => {
    const lists = withBankA(listsOf(createBooks()))

    expect(newNameRejection(lists, idOf(lists, '普通預金'), 'A銀行')).toBe('duplicateName')
    expect(newNameRejection(lists, idOf(lists, '定期預金'), 'A銀行')).toBeNull()
    // 勘定科目と同じ名前の補助科目は足せる
    expect(newNameRejection(lists, idOf(lists, '普通預金'), '現金')).toBeNull()
  })
})
