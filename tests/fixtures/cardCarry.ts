// カードの利用が翌年にまたがらない帳簿の繰越に渡す、年をまたぐ引き落としの材料（core/closing の CardCarry）。
import type { CardCarry } from '@core/closing'
import type { Card, PendingYearFile, YearFile } from '@core/model'

// 開始残高の合わせ直しでは、伝票を作らないはずなので、ID を作ろうとしたら失敗させる
function noVoucherId(): string {
  throw new Error('年をまたぐ引き落としの伝票は、作らないはず')
}

// carryOverYear に渡す、カードの設定と ID の作り方。呼ぶたびに、1から数え直す ID の作り方を返す（同じ前の年からは、同じ翌年ができる）。
// 年をまたぐ引き落としは無いが、前の年に資産があると、翌年の減価償却の伝票の ID を作る（保存形式.md 4.6）
export function noCards(): { cards: Card[]; newVoucherId: () => string } {
  let count = 0
  return {
    cards: [],
    newVoucherId: () => {
      count += 1
      return `v_carried${String(count).padStart(5, '0')}`
    },
  }
}

export const NO_CARD_CARRY: CardCarry = { cards: [], today: '2025-01-05', at: '2025-01-05T10:00:00+09:00', newVoucherId: noVoucherId }

// 合わせた年度（新しい伝票は番号をまだ持たない形）を、帳簿に入った年度として扱う。新しい伝票が無いことを確かめる
export function enteredYear(year: PendingYearFile): YearFile {
  if (year.vouchers.some((voucher) => !voucher.draft && voucher.no === null)) throw new Error('番号の無い新しい伝票がある')
  return year as YearFile
}
