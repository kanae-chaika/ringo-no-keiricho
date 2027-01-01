// 欄の間違い（空でない値を断る理由）と、足りない欄（空の欄）の理由を出すとき（要件定義.md 3章、Issue 旧#73 の2）。
// 打っている途中の欄（typingField）には、間違いを出さない。出すのは、欄を離れてから。
// 保存のボタンがある5画面（はじめの画面・事業所の名前・カードの設定・事務手続の書類・資産管理台帳）は、赤い枠と理由の文を分けて出す。
// - 赤い枠（isFrameShown）: 間違いは、欄を離れたときに出す。足りない欄は、「保存」「作る」などを押すまで出さない。
// - 理由の文（isReasonShown）: 押したときに、そのときの間違い・足りない欄に出す。その欄を打ち直すか、理由が無くなると消え、次に押すまで出さない。
// 表の行の欄（出納帳・カード・振替伝票）は、行の入力の処理（rowEditing.ts）が受け持つ。
import { readonly, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'
import { isFocusKeptInside } from './outsidePress'

export type TypingField<Field extends string> = {
  // 打っている欄。打っていなければ null
  typingField: Readonly<Ref<Field | null>>
  // 欄に文字を打った（input のイベント）
  startTyping: (field: Field) => void
  // 欄の blur。別のウインドウやアプリへ移っただけ（戻ったときのために、欄が activeElement のまま残る）では、離れたことにしない
  leave: (event: FocusEvent) => void
  // 欄を離れずに、打ち終えたことにする（ボタンを押して確かめたとき、入力欄を開き直したとき）
  stopTyping: () => void
  // 「保存」「作る」などを押した。打っている途中もやめる
  trySubmit: () => void
  // 入力欄を開き直した・取り消したので、押していないことに戻す
  resetSubmit: () => void
  // 理由のある欄を、赤い枠にするか。押したときに理由のあった欄は出す。ほかは、空の欄（isBlank）には出さず、間違いは打っている欄でなければ出す
  isFrameShown: (field: Field, isBlank: boolean) => boolean
  // 理由のある欄の下に、理由の文を出すか。押したときに理由のあった欄にだけ出す
  isReasonShown: (field: Field) => boolean
}

// findProblemFields は、今、理由（間違い・足りない）のある欄を返す。打っている欄だけを使う所（訂正・削除の履歴の日付の絞り込み）は渡さない
export function useTypingField<Field extends string>(findProblemFields: () => readonly Field[] = () => []): TypingField<Field> {
  const typingField = ref<Field | null>(null) as Ref<Field | null>
  // 押したときに理由のあった欄
  const pressedFields = shallowRef<ReadonlySet<Field>>(new Set())

  function keepPressedFields(isKept: (field: Field) => boolean): void {
    const kept = [...pressedFields.value].filter(isKept)
    if (kept.length !== pressedFields.value.size) pressedFields.value = new Set(kept)
  }

  // 理由が無くなった欄は、また同じ理由になっても、次に押すまで文を出さない
  watch(findProblemFields, (fields) => keepPressedFields((field) => fields.includes(field)), { flush: 'sync' })

  function startTyping(field: Field): void {
    typingField.value = field
    keepPressedFields((pressed) => pressed !== field)
  }

  function stopTyping(): void {
    typingField.value = null
  }

  function leave(event: FocusEvent): void {
    if (isFocusKeptInside(event)) return
    stopTyping()
  }

  function trySubmit(): void {
    stopTyping()
    pressedFields.value = new Set(findProblemFields())
  }

  function resetSubmit(): void {
    pressedFields.value = new Set()
  }

  function isReasonShown(field: Field): boolean {
    return pressedFields.value.has(field)
  }

  function isFrameShown(field: Field, isBlank: boolean): boolean {
    return isReasonShown(field) || (!isBlank && typingField.value !== field && findProblemFields().includes(field))
  }

  return {
    typingField: readonly(typingField) as Readonly<Ref<Field | null>>,
    startTyping,
    leave,
    stopTyping,
    trySubmit,
    resetSubmit,
    isFrameShown,
    isReasonShown,
  }
}
