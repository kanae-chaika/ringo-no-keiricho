// 確定済みの年度を用意する（確定の処理 closeYear は通さない。按分の伝票は入らない）。
// 確定済みの年度での動きを確かめるテストの用意に使う。確定の処理そのものは、tests/closing-close.test.ts と tests/closing-allocation.test.ts で確かめる。
import type { YearFile } from '@core/model'

export function asClosedYear(year: YearFile, closedAt: string): YearFile {
  return { ...year, status: 'closed', closedAt }
}

// 見本の帳簿（2024年）を確定済みの年度として開くときの、確定した日時。
// 見本の帳簿は前に確定した按分の伝票が入っているので、未確定のままだと、帳票の按分の金額が今の時点の金額に変わり、出力の前に知らせが出る（要件定義.md 5.5）
export const CLOSED_AT = '2024-12-31T23:00:00+09:00'

// 見本の帳簿の年度を、確定済みにする。isEditable が真なら、未確定のまま返す
export function closedUnlessEditable(year: YearFile, isEditable: boolean | undefined): YearFile {
  return isEditable === true ? year : asClosedYear(year, CLOSED_AT)
}
