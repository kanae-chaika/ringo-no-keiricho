// 入力している行から、上・下の行へ移る流れ（出納帳の画面・カードの画面。要件定義.md 4章・5.1・5.2）。
// 2つの画面が同じ動きになるよう、移れるかの判定と、行を離れて隣の行か新しい行へ入る流れをここに置く。
// 隣の行の決め方、行の評価、行を離れる処理、行へ入る処理は画面ごとに違うので、画面が渡す。
import { nextTick } from 'vue'
import type { RowLeaveReason } from './rowEditing'

export type RowDirection = 'forward' | 'backward'

// 行の入力が同じか（どの欄の値も同じ）
export function isSameRowInput<Input extends object>(a: Input, b: Input): boolean {
  return (Object.keys(a) as (keyof Input)[]).every((key) => a[key] === b[key])
}

// return で欄から出たあと（フォーカスがどこにも無い）に、画面へ届いた tab と return。tab は、出た欄の次の欄へ移し（shift なら前）、return は、行を確定して閉じる。
// 入力している行が無いなど、受けないほうは null を渡す。受け持ったら真
export function handleKeyOutsideFields(event: KeyboardEvent, actions: { moveByTab: ((isBackward: boolean) => void) | null; confirm: (() => void) | null }): boolean {
  if (event.metaKey || event.ctrlKey || event.altKey || document.activeElement !== document.body) return false
  if (event.key === 'Tab' && actions.moveByTab !== null) {
    event.preventDefault()
    actions.moveByTab(event.shiftKey)
    return true
  }
  // 欄から出た return そのもの（defaultPrevented）と、押し続けた return では確定しない
  if (event.key === 'Enter' && !event.shiftKey && !event.repeat && !event.defaultPrevented && actions.confirm !== null) {
    event.preventDefault()
    actions.confirm()
    return true
  }
  return false
}

export type RowNavigationOptions<Field extends string, View, Input> = {
  // 行に入ったときに最初に入る欄（日付・利用日）
  firstField: Field
  // 入力している行があるか、新しい行を入力しているか
  hasActiveRow: () => boolean
  isNewRowActive: () => boolean
  // 入力している行に、残すものがあるか（既にある行か、自分で入れた値がある新しい行）。無い新しい行は赤くしない
  hasRowContent: () => boolean
  // いまの行の評価。必要な欄がそろっているか、選んでいない補助科目の文字があるか、赤くする欄（左から）
  canConfirm: () => boolean
  hasUnchosenSubAccountText: () => boolean
  problemFields: () => readonly Field[]
  // 入力している行の、帳簿にある元の行（新しい行は null）と、まだ保存していない変更があるか
  savedRowOf: () => { draft: boolean } | null
  hasUnsavedRowInput: () => boolean
  // 下へ進めないいちばん下の行で、↓ を押しても何も起きない画面か（出納帳。赤くせず、カーソルも動かさない）
  isDownIgnoredOnLastRow?: boolean
  // 入力している行を赤くしたままにする
  keepDraft: () => void
  // 入力している行の欄に入る
  enterField: (field: Field) => Promise<void>
  // いまの行から見て、移る行。無ければ null
  neighborRow: (direction: RowDirection) => View | null
  // 入力している行を離れ、保存する
  leave: (reason: RowLeaveReason | undefined) => void
  // 保存したあとの表で、移る行（保存で表示が別の月へ移ると、表から消えて undefined）
  findView: (neighbor: View) => View | undefined
  // 入力の行にしない行へ移る（出納帳の、伝票を開く行）。field は ↑・↓ で移るときの、いまの欄（tab では null）。受け持ったら真
  enterOtherRow?: (view: View, direction: RowDirection, field: Field | null) => Promise<boolean>
  inputOf: (view: View) => Input | null
  lastFieldOf: (input: Input) => Field
  sameFieldOf: (input: Input, field: Field) => Field
  activateRow: (view: View, field: Field) => void
  activateNewRow: (field: Field) => void
}

export function useRowNavigation<Field extends string, View, Input>(options: RowNavigationOptions<Field, View, Input>) {
  // 入力している行の下に、新しい行を出してよいか（return で確定して閉じてよいかも、同じ）。必要な欄がそろっているか、帳簿にある確定した行を開いただけのとき
  // （前の決まりで確定した行などは、今の決まりではそろっていないが、開いただけでは入力途中にしない）
  function canLeaveLastRow(): boolean {
    if (options.canConfirm()) return true
    if (options.hasUnchosenSubAccountText()) return false
    const saved = options.savedRowOf()
    return saved !== null && !saved.draft && !options.hasUnsavedRowInput()
  }

  // 書きかけの行の下に行が無く、新しい行も出せないか
  function isStuckOnLastRow(): boolean {
    if (options.neighborRow('forward') !== null || !options.hasActiveRow()) return false
    return !canLeaveLastRow()
  }

  // ↓ を押しても何も起きないか（下へ進めないいちばん下の行。行の部品が、欄を離れた扱いにする前に確かめる）
  function isDownIgnored(): boolean {
    return options.isDownIgnoredOnLastRow === true && isStuckOnLastRow()
  }

  // tab で下の行の最初の欄へ、shift + tab で上の行の最後の欄へ、↑・↓ で上・下の行の同じ欄（field）へ移る。保存すると行の場所が動くことがあるので、移る行は保存する前に決める。
  // 下に行が無いとき（いまの行に必要な欄がそろっているときだけ）と、保存で表示が別の月へ移って、移る行が表から消えたときは、新しい行へ移る。上に行が無ければ動かない
  async function moveToNeighborRow(direction: RowDirection, field: Field | null = null, reason?: RowLeaveReason): Promise<void> {
    const neighbor = options.neighborRow(direction)
    if (neighbor === null && direction === 'backward') return
    // 書きかけの行の下に行が無ければ、新しい行を出さない。tab は同じ行の最初の欄へ戻り、↓ は動かない。新しい行を出さない画面の状態も同じ
    if (direction === 'forward' && isStuckOnLastRow()) {
      if (field !== null && isDownIgnored()) return
      // 足りない欄や間違いがあって進めないときは、行を赤くして理由を出し、いちばん左の直す欄に入る（何も入れていない新しい行は、赤くしない）
      const problem = options.problemFields().at(0)
      if (options.hasRowContent() && !canLeaveLastRow() && problem !== undefined) {
        options.keepDraft()
        await options.enterField(problem)
        return
      }
      if (field === null) await options.enterField(options.firstField)
      return
    }
    // 新しい行の ↓ は、行を確定して、次の新しい行の最初の欄へ移る
    if (direction === 'forward' && options.isNewRowActive()) field = null
    options.leave(reason)
    const view = neighbor === null ? undefined : options.findView(neighbor)
    if (view === undefined) {
      options.activateNewRow(field ?? options.firstField)
      return
    }
    if ((await options.enterOtherRow?.(view, direction, field)) === true) return
    const input = options.inputOf(view)
    if (input === null) return
    const firstField = direction === 'forward' ? options.firstField : options.lastFieldOf(input)
    const enteredField = field === null ? firstField : options.sameFieldOf(input, field)
    options.activateRow(view, enteredField)
    // 入力の行が描かれるのを待ってから、欄の文字を全部選ぶ
    await nextTick()
    await options.enterField(enteredField)
  }

  // 最後の欄の tab・最初の欄の shift + tab と、↑・↓ で、下・上の行へ移る
  function onEditorLeave(reason: RowLeaveReason, field: Field): void {
    const direction = reason === 'tab' || reason === 'down' ? 'forward' : 'backward'
    void moveToNeighborRow(direction, reason === 'up' || reason === 'down' ? field : null, reason)
  }

  return { moveToNeighborRow, onEditorLeave, isDownIgnored, canLeaveLastRow }
}
