// 事務手続の書類（要件定義.md 5.11、保存形式.md 3.6）。
// 書類の中身の組み立て・適用する日の決め方・保存する procedures の作り方・知らせの窓を出すかの判定を持つ。
// 今日の日付（YYYY-MM-DD）は引数で受け取る。
import type { OfficeFile, Procedure, YearFile } from '../model'

// 画面で入れる内容。deadline は、選択肢の文か、「その他（自由記入）」の欄に書いた文。
export type ProcedureInput = Omit<Procedure, 'from'>

// 「その他（自由記入）」のほかの、入力の期限の選択肢
export const PROCEDURE_DEADLINE_CHOICES: readonly string[] = ['取引の翌月末まで', '取引の日から2か月以内']

// 選択肢の一番下。選ぶと、すぐ下に書く欄が出る
export const FREE_DEADLINE = 'その他（自由記入）'

// まだ保存していないときに入れておく値（保存を押すまでファイルに書かない）
export const INITIAL_PROCEDURE_INPUT: Readonly<ProcedureInput> = { operator: '', deadline: '取引の日から2か月以内', location: '', other: '' }

// 適用する日の初めの値の、いちばん早い日。2026年以前の年度で作るときも、初めはこの日を入れておく（3.6）
const EARLIEST_PROCEDURE_FROM = '2027-01-01'

// 初めて作る書類の、適用する日の初めの値。その年度の1月1日（2026年以前の年度は 2027-01-01）
export function firstProcedureFrom(year: number): string {
  const from = `${year}-01-01`
  return from < EARLIEST_PROCEDURE_FROM ? EARLIEST_PROCEDURE_FROM : from
}

// 書類を使い始める前の年度か（2026年以前）。書類は作れるが、使うのは繰越したあとの2027年の帳簿から
export function isBeforeProcedureStart(year: number): boolean {
  return `${year}-01-01` < EARLIEST_PROCEDURE_FROM
}

// 書類を持つ年度か（白色申告の年度では、この画面を出さない）
export function isProcedureTarget(year: Pick<YearFile, 'filing'>): boolean {
  return year.filing === 'blue'
}

// 2027-05-10 → 2027年5月10日
export function formatProcedureDate(date: string): string {
  const [year, month, day] = date.split('-')
  return `${year}年${Number(month)}月${Number(day)}日`
}

// 保存のしかた。fix: 最後の書類を書き換える（修正）。next: 最後の書類を残して、次の書類を足す（次の書類を作る）。
// 書類がまだ無いときは、どちらでも初めての書類になる
export type ProcedureSaveMode = 'fix' | 'next'

// 適用する日が使えない理由。empty: 日付が入っていない。invalidYear: 年が4桁でない（0026年など）。notAfterPrevious: 前の書類の適用する日（previous）より後でない
export type ProcedureDateProblem = { type: 'empty' } | { type: 'invalidYear' } | { type: 'notAfterPrevious'; previous: string }

// 適用する日の間違い。無ければ null。書類は適用する日の古い順に並べる（保存形式.md 3.6）ので、前の書類より後の日付だけを使える。
export function findProcedureDateProblem(procedures: readonly Procedure[], from: string, mode: ProcedureSaveMode): ProcedureDateProblem | null {
  if (from === '') return { type: 'empty' }
  // 年の頭の0は、欄に年を打っている途中か、4桁に足りない年
  if (from < '1000-01-01') return { type: 'invalidYear' }
  const previous = procedures.at(mode === 'next' ? -1 : -2)
  if (previous === undefined || from > previous.from) return null
  return { type: 'notAfterPrevious', previous: previous.from }
}

// 入れている内容が、もとの値（修正なら最後の書類、初めての書類なら初めの値）から変わっているか
export function hasProcedureChanges(procedure: Procedure, base: Procedure): boolean {
  return (
    procedure.from !== base.from ||
    procedure.operator !== base.operator ||
    procedure.deadline !== base.deadline ||
    procedure.location !== base.location ||
    procedure.other !== base.other
  )
}

// 「保存」を押せるか。担当者・入力の期限・保存場所がそろっていて、適用する日が使えるとき。修正では、最後の書類から何か変えているときだけ。
export function canSaveProcedure(procedures: readonly Procedure[], procedure: Procedure, mode: ProcedureSaveMode): boolean {
  if ([procedure.operator, procedure.deadline, procedure.location].some((value) => value.trim() === '')) return false
  if (findProcedureDateProblem(procedures, procedure.from, mode) !== null) return false
  const last = procedures.at(-1)
  return last === undefined || mode === 'next' || hasProcedureChanges(procedure, last)
}

// 保存する procedures
export function applyProcedureChange(procedures: readonly Procedure[], procedure: Procedure, mode: ProcedureSaveMode): Procedure[] {
  const { from, operator, deadline, location, other } = procedure
  const kept = mode === 'fix' ? procedures.slice(0, -1) : procedures
  return [...kept, { from, operator, deadline, location, other }]
}

// 1月1日を過ぎても、まだ保存していないか（書類の画面に案内を出す）。
// 2026年以前の年度では出さない。書類を使う2027年の帳簿に書類があるかを、開いている帳簿だけでは確かめられないため
export function isProcedureLate(year: number, procedures: readonly Procedure[], today: string): boolean {
  return !isBeforeProcedureStart(year) && procedures.length === 0 && today > firstProcedureFrom(year)
}

// 翌年の帳簿へ写す書類（保存形式.md 3.6）。翌年の1月1日に使っているもの（from がその日以前の、最後のもの）と、それより後のもの。
// procedures は from の古い順（applyProcedureChange が、前より後の日付だけを最後に足す）。
export function proceduresForNextYear(procedures: readonly Procedure[], nextYear: number): Procedure[] {
  const firstDay = `${nextYear}-01-01`
  const inUse = procedures.reduce((last, procedure, index) => (procedure.from <= firstDay ? index : last), 0)
  return procedures.slice(inUse)
}

// 帳簿を作った直後に、書類が無いことを窓で知らせるか。
// 白色申告の年度・書類がある（前の年の書類を引き継いだ）ときは知らせない。
// 2026年以前の年度でも知らせる（作った書類は、繰越で2027年の帳簿に引き継がれる）。
// 新しい帳簿の作成と、翌年の帳簿の作成の両方から使う。
export function isMissingProcedureNoticeNeeded(office: Pick<OfficeFile, 'procedures'>, year: Pick<YearFile, 'filing'>): boolean {
  return isProcedureTarget(year) && office.procedures.length === 0
}

// inputRange: 画面で入れた内容が入る、body の中の範囲（画面の見本が、そこに枠を出す）。入れる所が無い項目は null
export type ProcedureDocumentSection = { heading: string; body: string; inputRange: { start: number; end: number } | null }

// 文の途中に、入れた内容をはさむ
function sectionWith(heading: string, before: string, value: string, after: string): ProcedureDocumentSection {
  return { heading, body: `${before}${value}${after}`, inputRange: { start: before.length, end: before.length + value.length } }
}

export type ProcedureDocument = {
  // 題。見本と同じ所で改行する
  titleLines: string[]
  officeName: string
  // 適用する日の1行と、その中の日付の範囲（画面の見本が、そこに枠を出す）。日付がまだ無ければ、日付の無い文と空の範囲
  applyLine: string
  applyInputRange: { start: number; end: number }
  sections: ProcedureDocumentSection[]
}

// 書類の中身（docs/design/Jimu.dc.html の書類の見本の文）。作成日は書かない。
// isFirst: 年度の初めの書類（「…からの帳簿に適用する。」）。そうでなければ、途中から変えた書類（「…から適用する。」）。
// その他は、空白だけなら項目ごと出さない。改行はそのまま持つ。
export function buildProcedureDocument(request: { officeName: string; procedure: Procedure; isFirst: boolean }): ProcedureDocument {
  const { procedure } = request
  const date = procedure.from === '' ? '' : formatProcedureDate(procedure.from)
  const sections: ProcedureDocumentSection[] = [
    sectionWith('1　入力担当者', '仕訳の入力は、領収書や請求書などの書類に基づいて、', procedure.operator, 'が行う。'),
    sectionWith('2　入力の期限', '入力担当者は、', procedure.deadline, 'に仕訳を入力する。'),
    { heading: '3　入力した内容の確認', body: '入力担当者は、仕訳を入力した日に内容を確認し、誤りがあれば速やかに訂正する。', inputRange: null },
    {
      heading: '4　訂正と削除',
      body: 'あとから誤りを見つけたときは、入力担当者が訂正または削除する。訂正・削除した日時と、変更前・変更後の内容は、会計アプリ「林檎の経理帳」の「訂正・削除の履歴」に残す。',
      inputRange: null,
    },
    sectionWith(
      '5　帳簿の保存',
      '入力担当者は、仕訳日記帳と総勘定元帳のデータを、',
      procedure.location,
      'に、法律で決められた期間保存する。その間は、画面と印刷ですぐに出せるようにしておく。',
    ),
  ]
  if (procedure.other.trim() !== '') sections.push({ heading: '6　その他', body: procedure.other, inputRange: null })
  return {
    titleLines: ['国税関係帳簿に係る電子計算機処理に関する', '事務手続を明らかにした書類'],
    officeName: request.officeName,
    applyLine: request.isFirst ? `${date}からの帳簿に適用する。` : `${date}から適用する。`,
    applyInputRange: { start: 0, end: date.length },
    sections,
  }
}
