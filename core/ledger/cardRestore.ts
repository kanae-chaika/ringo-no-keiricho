// バックアップの内容に戻すときの、カードの設定と年度の合わせ方（保存形式.md 6章「この時点に戻す」、order の回答1）。
// 年度のファイルのカードの利用・伝票は、カードの設定（office.json）のカードを ID で指す。片方だけを戻しても、指す先が無くならないようにする。
// ファイルには触らず、データを受け取ってデータを返す。渡された値は書き換えない。
import { validateOfficeFile } from '../io/validate'
import type { Card, OfficeFile, YearAccount, YearFile } from '../model'
import { isCardUsed } from './cardEdit'
import { isBookCard } from './cardVouchers'
import { findRoleAccount } from './names'
import { addMissingToOffice } from './reconcileAccounts'

// 残したカード。残せないとき（残すと office.json が読み込みの検査を通らない・同じ名前のカードがある）は、そのカードの名前
export type KeptCardsResult = { ok: true; office: OfficeFile } | { ok: false; cardName: string }

// カードの設定を before から after に替えると、消えるか、口座の種類（帳簿にある口座か、ない口座か）が変わるカード。使っているカードを、こう替えてはいけない
export function cardsLostOrSwitched(before: readonly Card[], after: readonly Card[]): Card[] {
  const afterById = new Map(after.map((card) => [card.id, card]))
  return before.filter((card) => afterById.get(card.id)?.payFrom.type !== card.payFrom.type)
}

// 「勘定科目などの設定」だけを戻すときに、戻す内容（restored）へ、今の設定（current）のカードを残す。
// 残すのは、開いている年度か、同じ年度のほかのファイル（元の年度・修正版。siblingCardIds は、それらが使っているカードの ID）が使っていて、
// 戻す内容に無いカード（口座の種類が今と違うカードは、戻すと利用と食い違うので、今の設定のまま残す）。
// 残すカードが指す勘定科目・補助科目が戻す内容に無ければ、年度のファイルの勘定科目から足す（保存形式.md 4.2 と同じ扱い）。年度のファイルにも無ければ、今の設定から足す
export function keepUsedCards(restored: OfficeFile, current: OfficeFile, year: YearFile, siblingCardIds: ReadonlySet<string>): KeptCardsResult {
  const kept = cardsLostOrSwitched(current.cards, restored.cards).filter((card) => isCardUsed(year, card.id) || siblingCardIds.has(card.id))
  if (kept.length === 0) return { ok: true, office: restored }
  const keptIds = new Set(kept.map((card) => card.id))
  const cards: Card[] = [...restored.cards.filter((card) => !keptIds.has(card.id)), ...kept]
  const accounts = addMissingToOffice(addMissingToOffice(restored.accounts, year.accounts), accountsOfCards(kept, current))
  const office: OfficeFile = { ...restored, cards, accounts }
  for (const card of kept) {
    if (cards.some((other) => other.id !== card.id && other.name === card.name)) return { ok: false, cardName: card.name }
  }
  return validateOfficeFile(office).length === 0 ? { ok: true, office } : { ok: false, cardName: kept[0].name }
}

// 帳簿にある口座のカード（cards）が指す、引き落とし口座と未払金の補助科目だけを、設定（office）から取り出す
function accountsOfCards(cards: readonly Card[], office: OfficeFile): YearAccount[] {
  const bookCards = cards.filter(isBookCard)
  const accountIds = new Set(bookCards.map((card) => card.payFrom.accountId))
  const subAccountIds = new Set(bookCards.flatMap((card) => [card.payFrom.subAccountId, card.unpaidSubAccountId]))
  return office.accounts
    .map((account) => ({ ...account, opening: 0, subAccounts: account.subAccounts.filter((sub) => subAccountIds.has(sub.id)).map((sub) => ({ ...sub, opening: 0 })) }))
    .filter((account) => accountIds.has(account.id) || account.subAccounts.length > 0)
}

// 年度だけを戻すと、戻す年度とカードの設定が食い違うカード。name は、分かるときだけ（年度のファイルは、カードの名前を持たない）。
// missing は今の設定に無いカード、payFromDiffers は、戻す年度の利用・伝票が示す口座の種類（帳簿にある口座か、ない口座か）が今の設定と違うカード。
// 口座の種類が違うまま戻すと、次の保存で、カードの伝票が今の設定で作り直され、済んだ引き落としの伝票が消えたり、利用日の伝票の相手が変わったりする
export type YearCardConflict = { type: 'missing' | 'payFromDiffers'; cardId: string; name: string | null }

// 年度だけを戻すときに、戻す年度（backup）が使うカードのうち、今の設定（cards）と食い違う最初のカード。無ければ null
export function findYearCardConflict(backup: YearFile, cards: readonly Card[]): YearCardConflict | null {
  const currentById = new Map(cards.map((card) => [card.id, card]))
  const usedIds = [
    ...backup.cardUses.map((use) => use.cardId),
    ...backup.vouchers.flatMap((voucher) => (voucher.kind === 'cardPayment' ? [voucher.origin.cardId] : [])),
  ]
  for (const cardId of new Set(usedIds)) {
    const current = currentById.get(cardId)
    if (current === undefined) return { type: 'missing', cardId, name: cardNameInYear(backup, cardId) }
    const payFromType = payFromTypeInYear(backup, cardId)
    if (payFromType !== null && payFromType !== current.payFrom.type) return { type: 'payFromDiffers', cardId, name: current.name }
  }
  return null
}

// 年度のファイルから分かる、カードの口座の種類。引き落としの伝票か、引き落とし日（手で直した印を含む）のある利用があれば帳簿にある口座。
// 確定した利用に引き落とし日が無ければ帳簿にない口座。見分けられない（入力途中の利用だけ）ときは null
function payFromTypeInYear(year: YearFile, cardId: string): Card['payFrom']['type'] | null {
  const uses = year.cardUses.filter((use) => use.cardId === cardId)
  const hasPayment = year.vouchers.some((voucher) => voucher.kind === 'cardPayment' && voucher.origin.cardId === cardId)
  if (hasPayment || uses.some((use) => use.payDate !== null || use.payDateEdited)) return 'book'
  return uses.some((use) => !use.draft && use.payDate === null) ? 'private' : null
}

// 年度のファイルから分かるカードの名前。帳簿にある口座のカードは、伝票の未払金の補助科目の名前がカードの名前。分からなければ null
function cardNameInYear(year: YearFile, cardId: string): string | null {
  const unpaidId = findRoleAccount(year, 'unpaid').id
  const useIds = new Set(year.cardUses.filter((use) => use.cardId === cardId).map((use) => use.id))
  for (const voucher of year.vouchers) {
    const isOfCard = (voucher.kind === 'cardPayment' && voucher.origin.cardId === cardId) || (voucher.kind === 'cardUse' && useIds.has(voucher.origin.cardUseId))
    if (!isOfCard) continue
    for (const line of voucher.lines) {
      const entry = [line.debit, line.credit].find((item) => item !== null && item.accountId === unpaidId && item.subAccountName !== null)
      if (entry !== undefined && entry !== null && entry.subAccountName !== null) return entry.subAccountName
    }
  }
  return null
}
