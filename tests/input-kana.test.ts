import { describe, expect, expectTypeOf, it } from 'vitest'
import { isKanaOrNameEqual, isKanaOrNameIncluding, searchByKanaOrName } from '@core/input'
import { createInitialAccounts } from '@core/model'
import type { Account, Description, SubAccount } from '@core/model'

// 要件定義.md 3章・4章（KANA か名前の一部で探す）と、勘定科目の初期データ.md 7章（KANA のつづりの決まり）。
// KANA は前方一致、名前は部分一致。大文字と小文字は区別しない。候補は渡された一覧の順を保つ。
// 名前に当たる項目は、科目・補助科目では name、摘要では text。2つ目の引数で選ぶ。

function findByName(accounts: Account[], name: string): Account {
  const account = accounts.find((item) => item.name === name)
  if (!account) throw new Error(`${name} がない`)
  return account
}

function namesOf(items: readonly { name: string }[]): string[] {
  return items.map((item) => item.name)
}

// 架空の補助科目。初期データに KANA が CHA・CHU・JA で始まる・含む科目がないため、これで確かめる。
const FICTIONAL_SUB_ACCOUNTS: SubAccount[] = [
  { id: 'h_001', name: '茶葉', kana: 'CHABA', visible: true },
  { id: 'h_002', name: '中古品', kana: 'CHUUKOHIN', visible: true },
  { id: 'h_003', name: 'ジャム', kana: 'JAMU', visible: true },
]

describe('searchByKanaOrName', () => {
  describe('勘定科目の初期データ.md 7章のつづりの決まり（初期データの科目）', () => {
    it.each([
      // [決まり, 科目の名前, 科目の KANA, 片方のつづり, もう片方のつづり]
      ['SI と SHI', '仕掛品', 'SHIKAKARIHIN', 'SIKAKARI', 'SHIKAKARI'],
      ['TI と CHI', '土地', 'TOCHI', 'TOTI', 'TOCHI'],
      ['TU と TSU', '通信費', 'TSUUSHINHI', 'TUUSHINHI', 'TSUUSHINHI'],
      ['HU と FU', '不渡手形', 'FUWATARITEGATA', 'HUWATARI', 'FUWATARI'],
      ['ZI と JI', '事業主貸', 'JIGYOUNUSHIKASHI', 'ZIGYOUNUSHI', 'JIGYOUNUSHI'],
      ['DU と ZU', '預り金', 'AZUKARIKIN', 'ADUKARI', 'AZUKARI'],
      ['SYA と SHA', '車両運搬具', 'SHARYOUUNPANGU', 'SYARYOU', 'SHARYOU'],
      ['SYU と SHU', '修繕費', 'SHUUZENHI', 'SYUUZEN', 'SHUUZEN'],
      ['SYO と SHO', '商品', 'SHOUHIN', 'SYOUHIN', 'SHOUHIN'],
      ['TYO と CHO', '貯蔵品', 'CHOZOUHIN', 'TYOZOU', 'CHOZOU'],
      ['ZYU と JU', '専従者給与', 'SENJUUSHAKYUUYO', 'SENZYUU', 'SENJUU'],
      ['ZYO と JO', '固定資産除却損', 'KOTEISHISANJOKYAKUSON', 'KOTEISHISANZYOKYAKU', 'KOTEISHISANJOKYAKU'],
      ['長音のあり・なし（TOZA と TOUZA）', '当座預金', 'TOUZAYOKIN', 'TOZA', 'TOUZA'],
      ['長音のあり・なし（FUTSU と FUTSUU）', '普通預金', 'FUTSUUYOKIN', 'FUTSU', 'FUTSUU'],
      ['長音のあり・なし（データが長音なしで、打つほうが長音あり）', '貯蔵品', 'CHOZOUHIN', 'CHOUZOUHIN', 'CHOZOUHIN'],
    ])('%s: %s が両方のつづりで見つかる', (_rule, name, kana, oneSpelling, otherSpelling) => {
      const accounts = createInitialAccounts()
      const target = findByName(accounts, name)
      // テストの前提として、初期データの KANA を確かめる。
      expect(target.kana).toBe(kana)

      expect(searchByKanaOrName(accounts, 'name', oneSpelling)).toContain(target)
      expect(searchByKanaOrName(accounts, 'name', otherSpelling)).toContain(target)
    })
  })

  describe('勘定科目の初期データ.md 7章のつづりの決まり（架空の補助科目）', () => {
    it.each([
      ['TYA と CHA', '茶葉', 'TYABA', 'CHABA'],
      ['TYU と CHU', '中古品', 'TYUUKO', 'CHUUKO'],
      ['ZYA と JA', 'ジャム', 'ZYAMU', 'JAMU'],
    ])('%s: %s が両方のつづりで見つかる', (_rule, name, oneSpelling, otherSpelling) => {
      expect(namesOf(searchByKanaOrName(FICTIONAL_SUB_ACCOUNTS, 'name', oneSpelling))).toEqual([name])
      expect(namesOf(searchByKanaOrName(FICTIONAL_SUB_ACCOUNTS, 'name', otherSpelling))).toEqual([name])
    })

    it('データの KANA が訓令式でも、ヘボン式で打って見つかる', () => {
      const items: SubAccount[] = [{ id: 'h_101', name: '茶菓子', kana: 'TYAGASI', visible: true }]
      expect(namesOf(searchByKanaOrName(items, 'name', 'CHAGASHI'))).toEqual(['茶菓子'])
    })
  })

  describe('大文字と小文字', () => {
    it('小文字で打っても見つかる', () => {
      const accounts = createInitialAccounts()
      expect(searchByKanaOrName(accounts, 'name', 'futsu')).toContain(findByName(accounts, '普通預金'))
      expect(searchByKanaOrName(accounts, 'name', 'Toza')).toContain(findByName(accounts, '当座預金'))
    })

    it('データの KANA が小文字でも見つかる', () => {
      const items: SubAccount[] = [{ id: 'h_201', name: '架空口座', kana: 'kakuu', visible: true }]
      expect(namesOf(searchByKanaOrName(items, 'name', 'KAKUU'))).toEqual(['架空口座'])
    })
  })

  describe('KANA は前方一致', () => {
    it('KANA の途中の文字（YOKIN）では、普通預金と当座預金は見つからない', () => {
      const accounts = createInitialAccounts()
      const result = searchByKanaOrName(accounts, 'name', 'YOKIN')
      expect(result).not.toContain(findByName(accounts, '普通預金'))
      expect(result).not.toContain(findByName(accounts, '当座預金'))
    })

    it('どれにも当たらなければ空の一覧を返す', () => {
      expect(searchByKanaOrName(createInitialAccounts(), 'name', 'XXXXXX')).toEqual([])
    })
  })

  describe('名前は部分一致', () => {
    it('名前の一部（預金）で、当座預金と普通預金が見つかる', () => {
      const accounts = createInitialAccounts()
      const result = searchByKanaOrName(accounts, 'name', '預金')
      expect(result).toContain(findByName(accounts, '当座預金'))
      expect(result).toContain(findByName(accounts, '普通預金'))
    })

    it('名前の途中の文字（積立）で、定期積立と保険積立金が見つかる', () => {
      const accounts = createInitialAccounts()
      const result = searchByKanaOrName(accounts, 'name', '積立')
      expect(result).toContain(findByName(accounts, '定期積立'))
      expect(result).toContain(findByName(accounts, '保険積立金'))
    })

    it('名前の一部で見つかるものだけを返す', () => {
      const accounts = createInitialAccounts()
      const expected = accounts.filter((account) => account.name.includes('預金'))
      expect(searchByKanaOrName(accounts, 'name', '預金')).toEqual(expected)
    })
  })

  describe('候補の並び順', () => {
    it('名前で当たったものと KANA で当たったものが混ざっても、渡された一覧の順を保つ', () => {
      // 「AOBA」で、1件目は名前の一部で、2件目は KANA の前方一致で当たる。3件目は当たらない。
      const nameMatch: SubAccount = { id: 'h_301', name: '架空AOBA店', kana: 'KAKUUTEN', visible: true }
      const kanaMatch: SubAccount = { id: 'h_302', name: 'あおば商店', kana: 'AOBASHOUTEN', visible: true }
      const noMatch: SubAccount = { id: 'h_303', name: 'みどり商店', kana: 'MIDORISHOUTEN', visible: true }

      expect(searchByKanaOrName([nameMatch, noMatch, kanaMatch], 'name', 'AOBA')).toEqual([nameMatch, kanaMatch])
      expect(searchByKanaOrName([kanaMatch, noMatch, nameMatch], 'name', 'AOBA')).toEqual([kanaMatch, nameMatch])
    })
  })

  describe('補助科目も同じ関数で探せる', () => {
    it('補助科目の一覧を渡すと、補助科目の一覧が返る', () => {
      const result = searchByKanaOrName(FICTIONAL_SUB_ACCOUNTS, 'name', 'CHA')
      expectTypeOf(result).toEqualTypeOf<SubAccount[]>()
      expect(result).toEqual([FICTIONAL_SUB_ACCOUNTS[0]])
    })

    it('科目の一覧を渡すと、科目の一覧が返る', () => {
      const result = searchByKanaOrName(createInitialAccounts(), 'name', 'GENKIN')
      expectTypeOf(result).toEqualTypeOf<Account[]>()
      expect(namesOf(result)).toContain('現金')
    })
  })

  describe('摘要も同じ関数で探せる（名前に当たる項目は text）', () => {
    // 架空の摘要（保存形式.md 3.2 の形）。
    const descriptions: Description[] = [
      { id: 't_001', text: '1月分', kana: '1GATSUBUN' },
      { id: 't_002', text: '架空商店へ振込', kana: 'KAKUUSHOUTENHEFURIKOMI' },
      { id: 't_003', text: '架空文具', kana: 'KAKUUBUNGU' },
    ]

    it('摘要の一覧を渡すと、摘要の一覧が返る', () => {
      const result = searchByKanaOrName(descriptions, 'text', 'KAKUU')
      expectTypeOf(result).toEqualTypeOf<Description[]>()
      expect(result).toEqual([descriptions[1], descriptions[2]])
    })

    it('KANA の前方一致で見つかる（7章のつづりの決まりも同じ）', () => {
      expect(searchByKanaOrName(descriptions, 'text', 'KAKUUSYOU')).toEqual([descriptions[1]])
    })

    it('text の部分一致で見つかる', () => {
      expect(searchByKanaOrName(descriptions, 'text', '振込')).toEqual([descriptions[1]])
      expect(searchByKanaOrName(descriptions, 'text', '月分')).toEqual([descriptions[0]])
    })

    it('名前に当たる項目を持たないものを選ぶと、型の検査で誤りになる', () => {
      // 型の検査（yarn typecheck）で確かめる。呼び出しは実行しない。
      const callsWithWrongKey = () => [
        // @ts-expect-error 摘要は name を持たない。
        searchByKanaOrName(descriptions, 'name', 'KAKUU'),
        // @ts-expect-error 科目は text を持たない。
        searchByKanaOrName(createInitialAccounts(), 'text', 'GENKIN'),
        // @ts-expect-error 存在しない項目は選べない。
        searchByKanaOrName(descriptions, 'memo', 'KAKUU'),
      ]
      expectTypeOf(callsWithWrongKey).toBeFunction()
    })
  })

  describe('入力の前処理（全角の英数字、前後の空白）', () => {
    it('全角の英字で打っても、半角で打ったときと同じ結果になる', () => {
      const accounts = createInitialAccounts()
      const expected = searchByKanaOrName(accounts, 'name', 'FUTSU')
      expect(expected).toContain(findByName(accounts, '普通預金'))
      expect(searchByKanaOrName(accounts, 'name', 'ＦＵＴＳＵ')).toEqual(expected)
      expect(searchByKanaOrName(accounts, 'name', 'ｆｕｔｓｕ')).toEqual(expected)
    })

    it('全角の数字で打っても、半角で打ったときと同じ結果になる（KANA の前方一致）', () => {
      const descriptions: Description[] = [
        { id: 't_101', text: '架空の費用', kana: '1GATSUBUN' },
        { id: 't_102', text: '架空の費用', kana: '2GATSUBUN' },
      ]
      expect(searchByKanaOrName(descriptions, 'text', '１ＧＡＴＳＵ')).toEqual([descriptions[0]])
    })

    it('全角の数字で打っても、名前の部分一致は半角で打ったときと同じ結果になる', () => {
      const descriptions: Description[] = [
        { id: 't_201', text: '1月分', kana: 'ICHIGATSUBUN' },
        { id: 't_202', text: '2月分', kana: 'NIGATSUBUN' },
      ]
      expect(searchByKanaOrName(descriptions, 'text', '1月')).toEqual([descriptions[0]])
      expect(searchByKanaOrName(descriptions, 'text', '１月')).toEqual([descriptions[0]])
    })

    it.each([
      ['半角の空白', ' FUTSU '],
      ['全角の空白', '　FUTSU　'],
      ['半角と全角の空白の混在', ' 　FUTSU　 '],
    ])('KANA の前後に%sがあっても、無いときと同じ結果になる', (_label, query) => {
      const accounts = createInitialAccounts()
      const expected = searchByKanaOrName(accounts, 'name', 'FUTSU')
      expect(expected).toContain(findByName(accounts, '普通預金'))
      expect(searchByKanaOrName(accounts, 'name', query)).toEqual(expected)
    })

    it.each([
      ['半角の空白', ' 預金 '],
      ['全角の空白', '　預金　'],
    ])('名前の前後に%sがあっても、無いときと同じ結果になる', (_label, query) => {
      const accounts = createInitialAccounts()
      const expected = searchByKanaOrName(accounts, 'name', '預金')
      expect(expected).toContain(findByName(accounts, '普通預金'))
      expect(searchByKanaOrName(accounts, 'name', query)).toEqual(expected)
    })

    it('全角の英字と前後の空白が重なっても、半角で打ったときと同じ結果になる', () => {
      const accounts = createInitialAccounts()
      expect(searchByKanaOrName(accounts, 'name', '　ＴＯＺＡ ')).toEqual(searchByKanaOrName(accounts, 'name', 'TOZA'))
    })

    it.each([
      ['半角の空白', ' '],
      ['全角の空白', '　'],
      ['半角と全角の空白の混在', ' 　 '],
    ])('%sだけの入力は、空の入力と同じく全件が当たる', (_label, query) => {
      const accounts = createInitialAccounts()
      expect(searchByKanaOrName(accounts, 'name', '')).toEqual(accounts)
      expect(searchByKanaOrName(accounts, 'name', query)).toEqual(accounts)
    })
  })

  describe('比べる相手（名前・KANA）に全角の英数字が入っていても当たる', () => {
    // 架空の摘要。text は使う人が入れるので、全角の数字が入ることがある。
    const fullWidthDescriptions: Description[] = [
      { id: 't_101', text: '１月分家賃', kana: 'ICHIGATSUBUNYACHIN' },
      { id: 't_102', text: '架空ＡＢＣ商店', kana: 'ＫＡＫＵＵ' },
    ]

    it.each([
      ['全角で打つ', '１月'],
      ['半角で打つ', '1月'],
    ])('名前の全角の数字に、%sと当たる', (_, query) => {
      expect(searchByKanaOrName(fullWidthDescriptions, 'text', query).map((item) => item.id)).toEqual(['t_101'])
    })

    it.each([
      ['全角で打つ', 'ＡＢＣ'],
      ['半角で打つ', 'ABC'],
    ])('名前の全角の英字に、%sと当たる', (_, query) => {
      expect(searchByKanaOrName(fullWidthDescriptions, 'text', query).map((item) => item.id)).toEqual(['t_102'])
    })

    it.each([
      ['全角で打つ', 'ＫＡＫＵ'],
      ['半角で打つ', 'kaku'],
    ])('KANA が全角で入っていても、%sと前方一致で当たる', (_, query) => {
      expect(searchByKanaOrName(fullWidthDescriptions, 'text', query).map((item) => item.id)).toEqual(['t_102'])
    })
  })

  describe('ヘボン式でないつづりを打っている途中でも、最後に当たる科目が候補に残る（初期データの科目）', () => {
    it.each([
      // [決まり, 科目の名前, 科目の KANA, 1文字ずつ打っていくつづり]
      ['SI と SHI', '仕掛品', 'SHIKAKARIHIN', 'SIKAKARIHIN'],
      ['TI と CHI（語頭）', '地代家賃', 'CHIDAIYACHIN', 'TIDAIYATIN'],
      ['TI と CHI（語中）', '土地', 'TOCHI', 'TOTI'],
      ['TU と TSU', '通信費', 'TSUUSHINHI', 'TUUSINHI'],
      ['HU と FU', '不渡手形', 'FUWATARITEGATA', 'HUWATARITEGATA'],
      ['ZI と JI', '事業主貸', 'JIGYOUNUSHIKASHI', 'ZIGYOUNUSIKASI'],
      ['DU と ZU', '預り金', 'AZUKARIKIN', 'ADUKARIKIN'],
      ['SYA と SHA', '車両運搬具', 'SHARYOUUNPANGU', 'SYARYOUUNPANGU'],
      ['SYU と SHU', '修繕費', 'SHUUZENHI', 'SYUUZENHI'],
      ['SYO と SHO', '商品', 'SHOUHIN', 'SYOUHIN'],
      ['TYO と CHO', '貯蔵品', 'CHOZOUHIN', 'TYOZOUHIN'],
      ['TYO と CHO（長音のあり・なしと組み合わせ）', '長期借入金', 'CHOUKIKARIIREKIN', 'TYOKIKARIIREKIN'],
      ['ZYU と JU（ZYU の後に SYA）', '専従者給与', 'SENJUUSHAKYUUYO', 'SENZYUUSYAKYUUYO'],
      ['ZYO と JO', '固定資産除却損', 'KOTEISHISANJOKYAKUSON', 'KOTEISISANZYOKYAKUSON'],
    ])('%s: %s（KANA %s）が、%s を1文字ずつ打つどの時点でも残る', (_rule, name, kana, typed) => {
      const accounts = createInitialAccounts()
      const target = findByName(accounts, name)
      // テストの前提として、初期データの KANA を確かめる。
      expect(target.kana).toBe(kana)

      for (let length = 1; length <= typed.length; length += 1) {
        const query = typed.slice(0, length)
        expect(searchByKanaOrName(accounts, 'name', query), `${query} の時点`).toContain(target)
      }
    })
  })

  describe('ヘボン式でないつづりを打っている途中でも、最後に当たる科目が候補に残る（架空の補助科目）', () => {
    it.each([
      ['TYA と CHA', '茶葉', 'TYABA'],
      ['TYU と CHU', '中古品', 'TYUUKOHIN'],
      ['ZYA と JA', 'ジャム', 'ZYAMU'],
    ])('%s: %s が、%s を1文字ずつ打つどの時点でも残る', (_rule, name, typed) => {
      const target = FICTIONAL_SUB_ACCOUNTS.find((item) => item.name === name)
      if (!target) throw new Error(`${name} がない`)

      for (let length = 1; length <= typed.length; length += 1) {
        const query = typed.slice(0, length)
        expect(searchByKanaOrName(FICTIONAL_SUB_ACCOUNTS, 'name', query), `${query} の時点`).toContain(target)
      }
    })

    it('長音（OU）の後で TYA を打っている途中でも残る', () => {
      // TOUT・TOUTY の時点で、長音を1文字にした TO と、続きの CHA を合わせて比べる必要がある。
      const target: SubAccount = { id: 'h_401', name: '架空到着便', kana: 'TOUCHAKUBIN', visible: true }
      const typed = 'TOUTYAKUBIN'
      for (let length = 1; length <= typed.length; length += 1) {
        const query = typed.slice(0, length)
        expect(searchByKanaOrName([target], 'name', query), `${query} の時点`).toEqual([target])
      }
    })

    it('長音なしで打っても、途中の時点で長音ありの KANA が残る', () => {
      // TOT・TOTY の時点で、データの TOUCHAKU（長音を1文字にして TOCHAKU）が残る。
      const target: SubAccount = { id: 'h_402', name: '架空到着便', kana: 'TOUCHAKUBIN', visible: true }
      for (const query of ['TOT', 'TOTY', 'TOTYA']) {
        expect(searchByKanaOrName([target], 'name', query), `${query} の時点`).toEqual([target])
      }
    })
  })

  describe('当たってはいけない例', () => {
    it('G と打つと、普通預金は当たらない', () => {
      const accounts = createInitialAccounts()
      const result = searchByKanaOrName(accounts, 'name', 'G')
      expect(result).toContain(findByName(accounts, '現金'))
      expect(result).not.toContain(findByName(accounts, '普通預金'))
    })

    it('打っている途中の続きは、7章で同じとみなす組の続きだけ（TY では TSU・CHI で始まる科目は当たらない）', () => {
      const accounts = createInitialAccounts()
      const result = searchByKanaOrName(accounts, 'name', 'TY')
      expect(result).toContain(findByName(accounts, '貯蔵品'))
      expect(result).not.toContain(findByName(accounts, '通信費'))
      expect(result).not.toContain(findByName(accounts, '地代家賃'))
    })

    it('SY では SHI で始まる科目は当たらない', () => {
      const accounts = createInitialAccounts()
      const result = searchByKanaOrName(accounts, 'name', 'SY')
      expect(result).toContain(findByName(accounts, '商品'))
      expect(result).not.toContain(findByName(accounts, '仕掛品'))
    })

    it('ZY では JI で始まる科目は当たらない', () => {
      const result = searchByKanaOrName(
        [...FICTIONAL_SUB_ACCOUNTS, { id: 'h_501', name: '架空自転車', kana: 'JITENSHA', visible: true }],
        'name',
        'ZY',
      )
      expect(namesOf(result)).toEqual(['ジャム'])
    })

    it('打っている途中の続きも前方一致で、KANA の途中には当たらない（Z で預り金は当たらない）', () => {
      const accounts = createInitialAccounts()
      expect(searchByKanaOrName(accounts, 'name', 'Z')).not.toContain(findByName(accounts, '預り金'))
    })
  })
})

// ひらがな・カタカナで探す。ヘボン式のアルファベットに直して KANA と比べ、名前とは、ひらがなとカタカナを同じものとして比べる。
// 3つの関数（候補を探す・全部が一致するか・含むか）が、同じ探し方を使う。
describe('ひらがな・カタカナで探す', () => {
  // KANA が空の補助科目（架空）。名前でだけ探せる。
  const NET: SubAccount = { id: 'h_601', name: 'ネット', kana: '', visible: true }
  const HIRAGANA_NAME: SubAccount = { id: 'h_602', name: 'あおば商店', kana: '', visible: true }

  describe('searchByKanaOrName', () => {
    it.each([
      // [打つ文字, 科目の名前, 科目の KANA]
      ['つう', '通信費', 'TSUUSHINHI'],
      ['つうしんひ', '通信費', 'TSUUSHINHI'],
      ['ざっぴ', '雑費', 'ZAPPI'],
      ['しんぶん', '新聞図書費', 'SHINBUNTOSHOHI'],
      ['しゃりょう', '車両運搬具', 'SHARYOUUNPANGU'],
      ['じぎょう', '事業主貸', 'JIGYOUNUSHIKASHI'],
      ['ふつう', '普通預金', 'FUTSUUYOKIN'],
      ['あず', '預り金', 'AZUKARIKIN'],
      ['げんきん', '現金', 'GENKIN'],
    ])('ひらがなの「%s」で、%s（KANA %s）が見つかる', (typed, name, kana) => {
      const accounts = createInitialAccounts()
      const target = findByName(accounts, name)
      // テストの前提として、初期データの KANA を確かめる。
      expect(target.kana).toBe(kana)

      expect(searchByKanaOrName(accounts, 'name', typed)).toContain(target)
    })

    it('カタカナで打っても、ひらがなで打ったときと同じ結果になる', () => {
      const accounts = createInitialAccounts()
      const expected = searchByKanaOrName(accounts, 'name', 'つう')
      expect(expected).toContain(findByName(accounts, '通信費'))
      expect(searchByKanaOrName(accounts, 'name', 'ツウ')).toEqual(expected)
    })

    it('ひらがなでも KANA は前方一致で、KANA の途中の文字（よきん）では普通預金は見つからない', () => {
      const accounts = createInitialAccounts()
      expect(searchByKanaOrName(accounts, 'name', 'よきん')).not.toContain(findByName(accounts, '普通預金'))
    })

    it('ひらがなの「つう」は、KANA が TSU で始まらない科目（現金）には当たらない', () => {
      const accounts = createInitialAccounts()
      expect(searchByKanaOrName(accounts, 'name', 'つう')).not.toContain(findByName(accounts, '現金'))
    })

    it('KANA が空でも、名前がカタカナの「ネット」が、ひらがなの「ねっと」で見つかる', () => {
      expect(namesOf(searchByKanaOrName([NET, ...FICTIONAL_SUB_ACCOUNTS], 'name', 'ねっと'))).toEqual(['ネット'])
    })

    it('名前がひらがなの「あおば商店」が、カタカナの「アオバ」で見つかる', () => {
      expect(namesOf(searchByKanaOrName([HIRAGANA_NAME, NET], 'name', 'アオバ'))).toEqual(['あおば商店'])
    })

    it('アルファベット（tsu）と漢字（通信）で探した結果は、今と同じ', () => {
      const accounts = createInitialAccounts()
      expect(namesOf(searchByKanaOrName(accounts, 'name', 'tsu'))).toEqual(['通信費'])
      expect(namesOf(searchByKanaOrName(accounts, 'name', '通信'))).toEqual(['通信費'])
    })
  })

  describe('isKanaOrNameEqual', () => {
    const COMMUNICATION: SubAccount = { id: 'h_701', name: '通信費', kana: 'TSUUSHINHI', visible: true }

    it('ひらがな・カタカナが KANA の全部と一致すれば真、途中までなら偽', () => {
      expect(isKanaOrNameEqual(COMMUNICATION, 'name', 'つうしんひ')).toBe(true)
      expect(isKanaOrNameEqual(COMMUNICATION, 'name', 'ツウシンヒ')).toBe(true)
      expect(isKanaOrNameEqual(COMMUNICATION, 'name', 'つうしん')).toBe(false)
    })

    it('名前は、ひらがなとカタカナを同じものとして、全部が一致すれば真', () => {
      expect(isKanaOrNameEqual(NET, 'name', 'ねっと')).toBe(true)
      expect(isKanaOrNameEqual(NET, 'name', 'ねっ')).toBe(false)
    })
  })

  describe('isKanaOrNameIncluding', () => {
    const COMMUNICATION: SubAccount = { id: 'h_702', name: '通信費', kana: 'TSUUSHINHI', visible: true }

    it('ひらがなが KANA の途中に含まれれば真、含まれなければ偽', () => {
      expect(isKanaOrNameIncluding(COMMUNICATION, 'name', 'しんひ')).toBe(true)
      expect(isKanaOrNameIncluding(COMMUNICATION, 'name', 'げんきん')).toBe(false)
    })

    it('名前は、ひらがなとカタカナを同じものとして、含めば真', () => {
      expect(isKanaOrNameIncluding(NET, 'name', 'っと')).toBe(true)
      expect(isKanaOrNameIncluding(NET, 'name', 'めーる')).toBe(false)
    })
  })

  // KANA と比べる形にすると空になる入力（促音・長音だけ）。どの KANA にも当たってしまうので、名前だけで比べる
  describe('KANA に直すと空になる入力', () => {
    const CASH: SubAccount = { id: 'h_801', name: '現金', kana: 'GENKIN', visible: true }
    const MISCELLANEOUS: SubAccount = { id: 'h_802', name: '雑費', kana: 'ZAPPI', visible: true }
    const COPY: SubAccount = { id: 'h_803', name: 'コピー代', kana: 'KOPIDAI', visible: true }

    it('ほかのかなと並んだ促音は、今までどおり KANA で当たる', () => {
      expect(namesOf(searchByKanaOrName([CASH, MISCELLANEOUS], 'name', 'ざっぴ'))).toEqual(['雑費'])
    })

    it.each(['っ', 'ー', 'ッ', 'っー'])('「%s」だけの入力は、KANA では当てず、名前に含む項目だけを返す', (query) => {
      expect(namesOf(searchByKanaOrName([CASH, MISCELLANEOUS], 'name', query))).toEqual([])
    })

    it('「ー」「っ」を名前に含む項目は、名前で当たる', () => {
      expect(namesOf(searchByKanaOrName([CASH, COPY, NET], 'name', 'ー'))).toEqual(['コピー代'])
      expect(namesOf(searchByKanaOrName([CASH, COPY, NET], 'name', 'っ'))).toEqual(['ネット'])
    })

    it('含むかの照合と、全部が一致するかの照合でも、KANA では当てない', () => {
      expect(isKanaOrNameIncluding(CASH, 'name', 'ー')).toBe(false)
      expect(isKanaOrNameIncluding(CASH, 'name', 'っ')).toBe(false)
      expect(isKanaOrNameIncluding(COPY, 'name', 'ー')).toBe(true)
      expect(isKanaOrNameEqual(CASH, 'name', 'ー')).toBe(false)
    })

    it('空の入力は、今までどおり全部を返す', () => {
      expect(namesOf(searchByKanaOrName([CASH, MISCELLANEOUS], 'name', ''))).toEqual(['現金', '雑費'])
      expect(namesOf(searchByKanaOrName([CASH, MISCELLANEOUS], 'name', '　'))).toEqual(['現金', '雑費'])
    })
  })
})
