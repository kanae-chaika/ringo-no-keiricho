// 入力している行（出納帳の行・カードの行）の、欄の動きと個別の按分（要件定義.md 4章・5.1・5.2・5.5）。
// 2つの行の部品が同じ動きになるよう、キー操作（tab・return・←・→・↑・↓・%）、離れた欄の管理、割合の欄の開閉、内訳と案内をここに置く。
// 欄の並び・候補・科目の欄は行ごとに違うので、行の部品が渡す。
import { computed, nextTick, ref } from 'vue'
import type { ComputedRef, Ref, ShallowRef } from 'vue'
import { findRoleAccount, previousBusinessPercent } from '@core/ledger'
import type { AccountIndex, AllocationTarget, RowAllocation } from '@core/ledger'
import type { YearFile } from '@core/model'
import { bulkAllocatedMessage, firstAllocationMessage } from './allocationMessages'
import { formatAmount } from './format'
import { horizontalMove, isChoosingEnter, isComposingKey, placeCaretAtEdge, selectFocusedText } from './keyboard'
import { isFocusKeptInside } from './outsidePress'

export type Focusable = { focus: () => void | Promise<void> }

// 行を離れる操作（最後の欄で tab、最初の欄で shift + tab、↑、↓）。どの行へ移るかは画面が決める
export type RowLeaveReason = 'tab' | 'shiftTab' | 'up' | 'down'

// 2つの行に共通の欄（摘要と、事業用の割合）。ほかの欄は Field で渡す
type RowField<Field extends string> = Field | 'text' | 'businessPercent'

export type RowEditingOptions<Field extends string> = {
  year: ComputedRef<YearFile>
  index: ComputedRef<AccountIndex>
  initialField: RowField<Field>
  fieldRefs: Record<RowField<Field>, Readonly<ShallowRef<Focusable | null>>>
  // tab・←・→ で移る、隣の欄。行の外なら null
  nextField: (field: RowField<Field>, direction: 'forward' | 'backward', isPercentOpen: boolean) => RowField<Field> | null
  // 欄へ入る前の処理。偽を返すと、その欄には入らない（カードの行の、引き落とし日の欄を開く）
  prepareField?: (field: RowField<Field>) => boolean
  // 割合の欄を閉じたあとに入る欄（払った金額の欄）
  amountField: RowField<Field>
  // 割合の欄に入れた文字（欄を開いていなければ null）と、行の評価の按分の内訳
  percentInput: ComputedRef<string | null>
  allocation: ComputedRef<RowAllocation | null>
  // 按分する経費（勘定科目・補助科目）。勘定科目が決まっていなければ null
  allocationTarget: ComputedRef<AllocationTarget | null>
  // 「按分」ボタンを出す行か（経費の行）と、割合の欄を開けるか（按分一括に登録していない経費か、元の行が同じ経費を個別に按分していた）
  hasAllocateButton: ComputedRef<boolean>
  canAllocate: ComputedRef<boolean>
  // 行の元の伝票。「前回の割合」を探すとき、自分の伝票は数えない。新しい行は null
  ownVoucherId: ComputedRef<string | null>
  // 割合の欄の文字を、行の入力へ入れる
  updatePercent: (businessPercentInput: string | null) => void
  leave: (reason: RowLeaveReason, field: RowField<Field>) => void
  // return の動きを決める、欄の種類（割合の欄は、行によらず同じなので渡さない）
  enterKindOf: (field: RowField<Field>) => 'date' | 'candidate' | 'amount'
  // return で、行を確定して閉じる。必要な欄がそろっているかは、画面が確かめる
  confirm: () => void
  // ↓ を押しても何も起きない行か（出納帳の、下へ進めないいちばん下の行）。真なら、欄を離れた扱いにもしない
  isDownIgnored?: () => boolean
}

export function useRowEditing<Field extends string>(options: RowEditingOptions<Field>) {
  const { year, index } = options

  // 一度離れた欄。間違いの理由は、欄を離れてから出す
  const leftFields = ref<ReadonlySet<RowField<Field>>>(new Set()) as Ref<ReadonlySet<RowField<Field>>>
  const currentField = ref(options.initialField) as Ref<RowField<Field>>
  // 打っている途中の欄（離れるまで。打ちかけの日付や金額を、間違いとして出さないため）
  const typingField = ref<RowField<Field> | null>(null) as Ref<RowField<Field> | null>

  function markLeft(field: RowField<Field>): void {
    typingField.value = null
    if (!leftFields.value.has(field)) leftFields.value = new Set([...leftFields.value, field])
  }

  // 欄を入れ替えて描き直す（科目を変えると、補助科目と金額の欄が変わる）のを待ってから移る
  async function focusField(field: RowField<Field>): Promise<void> {
    if (options.prepareField !== undefined && !options.prepareField(field)) return
    await nextTick()
    await options.fieldRefs[field].value?.focus()
  }

  // tab・↑・↓ で欄に入る。中の文字は全部選ぶ
  async function enterField(field: RowField<Field>): Promise<void> {
    await focusField(field)
    selectFocusedText()
  }

  // ←・→ で隣の欄へ移る。行の外へは出ない
  async function moveSideways(direction: 'forward' | 'backward'): Promise<void> {
    const next = options.nextField(currentField.value, direction, isPercentOpen.value)
    if (next === null) return
    await focusField(next)
    placeCaretAtEdge(direction)
  }

  // tab で、いまの欄から次（isBackward なら前）の欄へ移る。行の外へ出るときは、どの行へ移るかを画面に任せる。
  // 欄の tab のほか、最後の金額の欄の return と、return で欄から出たあとの tab（フォーカスが欄に無いので、画面が受ける）でも使う
  function moveByTab(isBackward: boolean): void {
    markLeft(currentField.value)
    const next = options.nextField(currentField.value, isBackward ? 'backward' : 'forward', isPercentOpen.value)
    if (next !== null) void enterField(next)
    else options.leave(isBackward ? 'shiftTab' : 'tab', currentField.value)
  }

  // return の動き（要件定義.md 4章「キーの動き」）。欄の部品が先に受けたあと（候補を決めたあと）に届く。
  // 必要な欄がそろっていれば、行を確定して閉じる（画面が決める）。候補を選ぶ return は、選んで欄から出るだけにする。
  // そろっていなければ、日付と候補の欄は、入れた値のまま欄から出る（次の欄へは進まない）。割合の欄と、最後ではない金額の欄では、何もしない。
  // 押し続けた return では確定しない（移った先の行まで閉じないように）。
  // 最後の金額の欄は、最後の欄の tab と同じで、行を確定して下の行へ進む。空の候補の欄は、欄の部品が候補を全部出すので、欄から出ない
  function onEnter(event: KeyboardEvent): void {
    if (!(event.target instanceof HTMLInputElement)) return
    const field = currentField.value
    const kind = field === 'businessPercent' ? 'percent' : options.enterKindOf(field)
    if (kind === 'amount' || kind === 'percent') {
      event.preventDefault()
      if (kind === 'amount' && options.nextField(field, 'forward', isPercentOpen.value) === null) moveByTab(false)
      else if (!event.repeat) options.confirm()
      return
    }
    if (kind === 'candidate' && event.target.value.trim() === '') return
    event.preventDefault()
    event.target.blur()
    if (!event.repeat && !isChoosingEnter(event)) options.confirm()
  }

  // 欄の部品が tab で値を確定したあと（キーは欄から行へ伝わる）、次の欄へ移す。
  function onKeydown(event: KeyboardEvent): void {
    // 日本語の変換中のキー（変換の確定の return など）は扱わない
    if (isComposingKey(event)) return
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key === 'Enter' && !event.shiftKey) {
      onEnter(event)
      return
    }
    // % で、按分の割合の欄を開く・閉じる。摘要の欄では、% は文字として入れる
    if (event.key === '%' && currentField.value !== 'text') {
      event.preventDefault()
      if (currentField.value !== 'businessPercent') togglePercent()
      return
    }
    if (event.key === 'Tab') {
      event.preventDefault()
      moveByTab(event.shiftKey)
      return
    }
    const sideways = horizontalMove(event)
    if (sideways !== null) {
      event.preventDefault()
      void moveSideways(sideways)
      return
    }
    if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && !event.shiftKey) {
      event.preventDefault()
      if (event.key === 'ArrowDown' && options.isDownIgnored?.() === true) return
      // 行に留まったときに、打っていた欄の間違いも出せるよう、離れた欄にする
      markLeft(currentField.value)
      options.leave(event.key === 'ArrowUp' ? 'up' : 'down', currentField.value)
    }
  }

  // ---- 個別の按分（要件定義.md 5.1・5.2・5.5） ----

  const isPercentOpen = computed(() => options.percentInput.value !== null)
  // 按分一括に登録した経費で、「按分」ボタン・% キーを押したか、按分をやめたか（個別には按分できない案内を出す。行を離れると消える）
  const isBulkNoticeShown = ref(false)
  // 同じ勘定科目・補助科目で、前に個別に按分した伝票の割合（自分の伝票は数えない）
  const previousPercent = computed(() => {
    const target = options.allocationTarget.value
    return target === null ? null : previousBusinessPercent(year.value.vouchers, target, options.ownVoucherId.value)
  })

  // 内訳（例: 通信費 8,500 と 事業主貸 1,500）。払った金額と割合が読めて、按分が成り立つときだけ。私用が0円なら事業主貸を出さない
  const breakdown = computed(() => {
    const amounts = options.allocation.value?.amounts ?? null
    const target = options.allocationTarget.value
    if (amounts === null || target === null) return []
    const items = [`${index.value.account(target.accountId).name} ${formatAmount(amounts.business)}`]
    if (amounts.private > 0) items.push(`${findRoleAccount(year.value, 'ownerDraw').name} ${formatAmount(amounts.private)}`)
    return items
  })

  // 初めて個別に按分したとき（年度で前に按分した行が無いとき）の案内。按分が成り立った（割合と金額が読めた）ときに出し、行を離れると消える
  const firstAllocationNote = computed(() => {
    const target = options.allocationTarget.value
    if (!isPercentOpen.value || options.allocation.value?.amounts == null || target === null || previousPercent.value !== null) return null
    const sub = target.subAccountId === null ? null : index.value.subAccount(target.accountId, target.subAccountId)
    return firstAllocationMessage(index.value.account(target.accountId).name, sub === null ? null : sub.name)
  })

  function openPercent(): void {
    options.updatePercent(previousPercent.value === null ? '' : String(previousPercent.value))
    void enterField('businessPercent')
  }

  function closePercent(): void {
    options.updatePercent(null)
    void enterField(options.amountField)
  }

  // 「按分」ボタンと % キー。按分一括に登録した経費では、割合の欄を開かず、個別に按分できない案内を出す（docs/design/InputStates.dc.html の11）
  function togglePercent(): void {
    if (!options.hasAllocateButton.value) return
    if (!options.canAllocate.value) isBulkNoticeShown.value = true
    else if (isPercentOpen.value) closePercent()
    else openPercent()
  }

  // 割合の欄の下の案内（赤くしない普通の文字。要件定義.md 5.5）。初めて個別に按分したときと、按分一括に登録した経費のとき
  const allocationNote = computed(
    () => firstAllocationNote.value ?? (isBulkNoticeShown.value && options.hasAllocateButton.value && !options.canAllocate.value ? bulkAllocatedMessage : null),
  )

  // 割合を空のまま欄を離れたら、按分をやめる
  function onPercentFocusout(event: FocusEvent): void {
    if (isFocusKeptInside(event)) return
    markLeft('businessPercent')
    if ((options.percentInput.value ?? '').trim() === '') options.updatePercent(null)
  }

  return {
    leftFields,
    currentField,
    typingField,
    markLeft,
    focusField,
    enterField,
    moveByTab,
    onKeydown,
    isPercentOpen,
    isBulkNoticeShown,
    breakdown,
    allocationNote,
    togglePercent,
    onPercentFocusout,
  }
}
