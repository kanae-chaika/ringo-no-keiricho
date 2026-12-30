// 候補から選ぶ欄（CandidateInput）に渡す、勘定科目・補助科目・摘要の候補の組み立て。出納帳の行と、振替伝票の行で使う。
// 並び（よく使う順）と、候補に出すかは core/ledger が決める。
import { isKanaOrNameEqual } from '@core/input'
import { listDescriptionCandidates, sortSubAccountsByUsage } from '@core/ledger'
import type { UsageCounts } from '@core/ledger'
import type { Account, Description, YearFile } from '@core/model'
import type { CandidateItem } from './CandidateInput.vue'

// 勘定科目・補助科目の候補
export function accountCandidate(item: { id: string; kana: string; name: string }): CandidateItem {
  return { id: item.id, kana: item.kana, name: item.name }
}

// 補助科目の候補。表示する補助科目（よく使う順）。勘定科目が決まっていなければ、候補は無い
export function subAccountCandidates(account: Account | null, counts: UsageCounts): CandidateItem[] {
  if (account === null) return []
  return sortSubAccountsByUsage(account, counts).map(accountCandidate)
}

// 欄の文字が、候補のどれかの名前か KANA と全部一致するか。
// 候補にあるのに選んでいないだけの文字に、「〜という勘定科目はありません」と出さないために使う（出納帳の行と振替伝票の行）
export function isCandidateName(items: readonly CandidateItem[], text: string): boolean {
  return items.some((item) => isKanaOrNameEqual(item, 'name', text))
}

// 摘要の候補。登録した摘要と、その勘定科目で過去に入れた摘要
export function descriptionCandidates(descriptions: readonly Description[], year: YearFile, accountId: string | null, counts: UsageCounts): CandidateItem[] {
  return listDescriptionCandidates(descriptions, year, accountId, counts).map((candidate) => ({ id: candidate.text, kana: candidate.kana, name: candidate.text }))
}
