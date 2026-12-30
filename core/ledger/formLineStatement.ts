// 合計残高試算表の損益計算書「確定申告の欄ごと」（要件定義.md 5.6、勘定科目の初期データ.md 8章、order「人が決めたこと」Q1〜Q4）。
// 金額は、勘定科目の終了残高（年度の開始からの累計）を、勘定科目の「確定申告の欄」で集める。
// 勘定科目の貸借が欄の貸借と違えば引く（合計残高試算表のまとまりの合計と同じ考え方）。
// 並びと番号は、年度の申告の種類で替える。青色申告は青色申告決算書、白色申告は収支内訳書（Issue 旧#64）。
import { formLineLabel, formLineLayout, sideOfFormLine } from '../model'
import type { FormLineEntryKey, FormLineFormulaKey, FormLineTerm, FormLineUnfilledKey, YearAccount, YearFile } from '../model'
import { calculateBalances, isInactiveBalance, signedAmount } from './balance'
import type { Balance } from './balance'
import type { TrialBalanceOptions } from './trialBalance'

// 欄の中の勘定科目。amount は欄の貸借で符号を付けた終了残高
export type FormLineAccount = { name: string; amount: number }

export type FormLineRow =
  | { type: 'heading'; name: string }
  // 欄の行。空いている欄の行は、勘定科目の名前を name に入れ、番号の数を超えた勘定科目は number を空にする
  | { type: 'line'; number: string; name: string; amount: number; accounts: FormLineAccount[] }
  | { type: 'formula'; key: FormLineFormulaKey; number: string; name: string; amount: number }
  // 金額を持たない行（白色申告の ⑳ 専従者控除・㉑ 所得金額）。金額は使う人が書く
  | { type: 'unfilled'; key: FormLineUnfilledKey; number: string; name: string }

export type FormLineStatement = {
  rows: FormLineRow[]
  // 金額のある、空いている欄に出す勘定科目の数（空いている欄の数を超えたら知らせる）
  blankAccountCount: number
  // 空いている欄の数（青色申告決算書は6つ、収支内訳書は5つ）
  blankLineCount: number
  // 金額のある「決算書に書かない」勘定科目の名前（勘定科目の一覧の順）
  unlistedAccountNames: string[]
  // 白色申告の年度で、専従者給与の勘定科目に金額があるか（どの欄にも入れずに知らせる）
  hasFamilyWagesAmount: boolean
}

type Member = { account: YearAccount; balance: Balance; amount: number }

type Groups = {
  // 欄の行ごとの勘定科目（勘定科目の一覧の順）
  lines: Map<FormLineEntryKey, Member[]>
  blank: Member[]
  unlisted: Member[]
  familyWages: Member[]
}

// 確定申告の欄ごとの勘定科目（勘定科目の一覧の順）。欄を持たない貸借対照表の勘定科目は入れない
function groupMembers(year: YearFile, options: TrialBalanceOptions): Groups {
  const balanceById = new Map(calculateBalances(year, options.period).map((result) => [result.accountId, result.balance]))
  const { placementOf } = formLineLayout(year.filing)
  const groups: Groups = { lines: new Map(), blank: [], unlisted: [], familyWages: [] }
  for (const account of year.accounts) {
    if (account.formLine === null) continue
    const balance = balanceById.get(account.id)
    if (balance === undefined) throw new Error(`科目 ${account.id} の残高がありません`)
    const member = { account, balance, amount: signedAmount(sideOfFormLine(account.formLine), account.side, balance.ending) }
    const placement = placementOf(account.formLine)
    switch (placement.type) {
      case 'line': {
        const members = groups.lines.get(placement.key) ?? []
        members.push(member)
        groups.lines.set(placement.key, members)
        break
      }
      case 'blank':
        groups.blank.push(member)
        break
      case 'unlisted':
        groups.unlisted.push(member)
        break
      case 'familyWages':
        groups.familyWages.push(member)
        break
    }
  }
  return groups
}

// 欄の中に出す勘定科目。「表示」を外した勘定科目は出さない。隠すがオンなら、取引の無い勘定科目も出さない（合計残高試算表と同じ）
function shownMembers(members: readonly Member[], options: TrialBalanceOptions): FormLineAccount[] {
  return members
    .filter(({ account, balance }) => account.visible && !(options.isInactiveHidden && isInactiveBalance(balance)))
    .map(({ account, amount }) => ({ name: account.name, amount }))
}

const sumOf = (members: readonly Member[]): number => members.reduce((sum, member) => sum + member.amount, 0)
const withAmount = (members: readonly Member[]): Member[] => members.filter((member) => member.amount !== 0)

// 確定申告の欄ごとの表を作る。確定した伝票だけを使う（calculateBalances と同じ）
export function buildFormLineStatement(year: YearFile, options: TrialBalanceOptions): FormLineStatement {
  const layout = formLineLayout(year.filing)
  const groups = groupMembers(year, options)
  const membersOf = (key: FormLineEntryKey): Member[] => groups.lines.get(key) ?? []
  const values = new Map<FormLineTerm['ref'], number>([['blank', sumOf(groups.blank)]])
  // 行を出すか（Q3）。隠すがオフなら、勘定科目の無い空欄の番号のほかは全部出す
  const shownKeys = new Set<FormLineTerm['ref']>()
  const isShown = (key: FormLineTerm['ref']): boolean => !options.isInactiveHidden || shownKeys.has(key)

  const rows: FormLineRow[] = []
  // 見出しは、その下の行が決まってから出すかを決める
  let pendingHeading: string | null = null
  const flushHeading = (): void => {
    if (pendingHeading !== null) rows.push({ type: 'heading', name: pendingHeading })
    pendingHeading = null
  }

  for (const definition of layout.rows) {
    switch (definition.type) {
      case 'heading':
        pendingHeading = definition.name
        // 経費の見出しは、いつも出す経費の計（青 ㉜・白 ⑱）の上にあるので、いつも出す
        if (definition.name === '経費') flushHeading()
        break
      case 'line': {
        const members = membersOf(definition.key)
        const amount = sumOf(members)
        values.set(definition.key, amount)
        if (amount !== 0 || members.some((member) => member.amount !== 0)) shownKeys.add(definition.key)
        if (!isShown(definition.key)) break
        flushHeading()
        rows.push({ type: 'line', ...formLineLabel(definition.key, year.filing), amount, accounts: shownMembers(members, options) })
        break
      }
      case 'blank': {
        const shown = groups.blank.filter(({ account, amount }) => account.visible && (!options.isInactiveHidden || amount !== 0))
        if (shown.length > 0) flushHeading()
        // 番号は、金額のある勘定科目から先に振る。0円の勘定科目が番号を使い切ると、隠す設定で番号が変わり、金額のある勘定科目に番号が付かない
        const ordered = [...shown.filter(({ amount }) => amount !== 0), ...shown.filter(({ amount }) => amount === 0)]
        ordered.forEach(({ account, amount }, index) => {
          rows.push({
            type: 'line',
            number: layout.blankNumbers[index] ?? '',
            name: account.name,
            amount,
            accounts: [{ name: account.name, amount }],
          })
        })
        break
      }
      case 'formula': {
        const amount = definition.terms.reduce((sum, term) => {
          const value = values.get(term.ref)
          if (value === undefined) throw new Error(`確定申告の欄 ${term.ref} が、使う前に計算されていません`)
          return sum + term.sign * value
        }, 0)
        values.set(definition.key, amount)
        if (!isFormulaShown(definition.key, isShown)) break
        // 計算の行は見出しを出さない（㊲・㊷ の見出しは、上の欄の行が出したもの。㊸ の前の、行の無い見出しは出さない）
        pendingHeading = null
        rows.push({ type: 'formula', key: definition.key, number: definition.number, name: definition.name, amount })
        break
      }
      case 'unfilled':
        pendingHeading = null
        rows.push({ type: 'unfilled', key: definition.key, number: definition.number, name: definition.name })
        break
    }
  }

  return {
    rows,
    blankAccountCount: withAmount(groups.blank).length,
    blankLineCount: layout.blankNumbers.length,
    unlistedAccountNames: withAmount(groups.unlisted).map((member) => member.account.name),
    hasFamilyWagesAmount: withAmount(groups.familyWages).length > 0,
  }
}

// 計算の行を出すか（Q3）。
// 青: ⑦・㉜・㉝・㊸ はいつも出す。④・⑥ は ②・③・⑤ のどれかが出るとき。㊲ は ㉞ が、㊷ は ㊳・㊴ のどちらかが出るとき
// 白: ④・⑩・⑰・⑱・⑲ はいつも出す。⑦・⑨ は ⑤・⑥・⑧ のどれかが出るとき
function isFormulaShown(key: FormLineFormulaKey, isShown: (key: FormLineTerm['ref']) => boolean): boolean {
  switch (key) {
    case 'subtotal':
    case 'costOfSales':
      return isShown('openingStock') || isShown('purchase') || isShown('closingStock')
    case 'reversalTotal':
      return isShown('reversal')
    case 'provisionTotal':
      return isShown('familyWages') || isShown('provision')
    case 'incomeTotal':
    case 'grossAmount':
    case 'otherExpenses':
    case 'expenses':
    case 'netAmount':
    case 'preDeductionIncome':
    case 'preFamilyDeductionIncome':
      return true
  }
}
