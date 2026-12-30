<script setup lang="ts">
// 帳簿の操作の前後に出す窓の外枠（docs/design/InputStates.dc.html の16）。事務手続の書類が無いときの窓、削除の確認の窓、保存せずに閉じるかの確認の窓、帳簿を作る窓などで使う。
// 置く側が出している間だけ、この部品を置く。<dialog> の showModal で開き、背景の画面を操作できないようにする。
// 開いたらフォーカスを、data-initial-focus を付けたボタンか欄（無ければ、下に並ぶボタンのいちばん前。帳簿を変えないほうを前に置く）に移し、閉じたら開く前の要素に戻す。isFocusedOnDialog のときは、窓そのものに置く。
// 開く前の要素が無くなっていたときは、戻す先を置く側に任せる（returnFocus）。
// 開いている間、tab では窓の中のボタン、入力欄、スクロールが必要な説明を移る。
// esc で閉じたとき（窓の close）は cancel を知らせる。置く側が部品を外して閉じたときは知らせない。
// isBusy が真の間（窓で始めた操作が終わるのを待つ間。置く側がボタンを押せなくする）は、esc でも閉じず、フォーカスを窓の中に残す。
import { onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import { isComposingKey } from './keyboard'

const props = defineProps<{
  // 窓で始めた操作が終わるのを待っている間か
  isBusy?: boolean
  // 開いたときに、フォーカスをボタンではなく窓そのものに置くか（入力の途中に出る窓で、打っていたキーがボタンを押さないようにする）
  isFocusedOnDialog?: boolean
  // 欄に入れてもらう窓か（読み上げで、知らせではなく、ふつうの窓として伝える）
  isForm?: boolean
}>()

const emit = defineEmits<{ cancel: []; returnFocus: [] }>()

const slots = defineSlots<{
  // 見出し・説明・ボタン（帳簿を変えないほうを前に置く）。見出しの無い窓（印刷・出力の前の知らせ）は title を置かない
  title?: () => unknown
  body: () => unknown
  actions: () => unknown
}>()

// 窓の読み上げ名にする要素。見出しがあれば見出し、無ければ説明
const titleId = useId()
const bodyId = useId()
const dialog = ref<HTMLDialogElement | null>(null)
const actions = ref<HTMLElement | null>(null)
// 窓を開く前にフォーカスがあった要素（閉じたら戻す）
let focusedBeforeOpen: HTMLElement | null = null
// 置く側が部品を外しているところか（外すときの close では cancel を知らせない）
let isUnmounting = false

onMounted(() => {
  focusedBeforeOpen = document.activeElement instanceof HTMLElement ? document.activeElement : null
  dialog.value?.showModal()
  if (props.isFocusedOnDialog) {
    dialog.value?.focus()
    return
  }
  const initial = dialog.value?.querySelector<HTMLElement>('[data-initial-focus]') ?? actions.value?.querySelector('button')
  initial?.focus()
})

onBeforeUnmount(() => {
  isUnmounting = true
  if (dialog.value?.open) dialog.value.close()
  const previous = focusedBeforeOpen
  if (previous !== null && previous !== document.body && previous.isConnected) previous.focus()
  else emit('returnFocus')
})

// 押せなくなったボタンからはフォーカスが外れ、後ろの画面へキーが届くので、ボタンが押せなくなったら、フォーカスを窓そのものに置く
watch(
  () => props.isBusy,
  (isBusy) => {
    if (isBusy) dialog.value?.focus()
  },
  { flush: 'post' },
)

// tab で移る先。ラジオボタンの組は、選んでいる1つだけ（組の中は矢印のキーで移る）
function listTabStops(): HTMLElement[] {
  const selector = 'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [data-dialog-scroll]'
  const found = Array.from(dialog.value?.querySelectorAll<HTMLElement>(selector) ?? [])
  return found.filter((element) => {
    if (element.hasAttribute('data-dialog-scroll')) {
      // 読んでいる途中で全文が収まるようになっても、そこから前後に移れるようにする
      return element === document.activeElement || element.scrollHeight > element.clientHeight
    }
    return !(element instanceof HTMLInputElement && element.type === 'radio') || element.checked
  })
}

// tab・shift + tab では、窓の中を順に移る（最後の次は最初。窓の外へは出ない）。待っている間は、どこへも移らない。
// 日本語の変換中の tab は、変換の候補を選ぶキーなので、欄を移らない。欄に入ったら、文字を全部選ぶ（要件定義.md 4章「キーの動き」）
function onTab(event: KeyboardEvent): void {
  if (isComposingKey(event)) return
  if (props.isBusy) {
    event.preventDefault()
    return
  }
  const stops = listTabStops()
  if (stops.length === 0) return
  event.preventDefault()
  const index = stops.findIndex((stop) => stop === document.activeElement)
  const step = event.shiftKey ? -1 : 1
  const next = index === -1 ? (event.shiftKey ? stops.length - 1 : 0) : (index + step + stops.length) % stops.length
  const target = stops[next]
  target.focus()
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) target.select()
}

// 待っている間は、esc で閉じない（キーと、窓の cancel の両方で止める）。日本語の変換をやめる esc でも閉じない
function onEscape(event: Event): void {
  if (props.isBusy || (event instanceof KeyboardEvent && isComposingKey(event))) event.preventDefault()
}

// 待っている間に閉じたとき（止めても、ブラウザが閉じることがある）は、cancel を知らせずに開き直す
function onClose(): void {
  if (isUnmounting) return
  if (props.isBusy) {
    dialog.value?.showModal()
    dialog.value?.focus()
    return
  }
  emit('cancel')
}
</script>

<template>
  <dialog
    ref="dialog"
    class="notice"
    :role="isForm ? 'dialog' : 'alertdialog'"
    :aria-labelledby="slots.title === undefined ? bodyId : titleId"
    :tabindex="isBusy || isFocusedOnDialog ? -1 : undefined"
    @close="onClose"
    @cancel="onEscape"
    @keydown.esc="onEscape"
    @keydown.tab="onTab"
  >
    <b v-if="slots.title !== undefined" :id="titleId" class="title"><slot name="title" /></b>
    <div :id="bodyId" class="body"><slot name="body" /></div>
    <div ref="actions" class="actions"><slot name="actions" /></div>
  </dialog>
</template>

<style scoped>
.notice {
  box-sizing: border-box;
  width: 100%;
  max-width: 480px;
  background: var(--gray-surface);
  color: var(--gray-text);
  border: none;
  border-radius: 12px;
  box-shadow: 0 12px 40px var(--popup-shadow);
  padding: 20px 22px;
}
/* 窓そのものは押せないので、フォーカスの枠を出さない（説明や窓の外側を押したときと、待っている間は、フォーカスが窓に移る） */
.notice:focus {
  outline: none;
}
.title {
  display: block;
  font-size: 15px;
  margin-bottom: 8px;
}
.body {
  margin-bottom: 18px;
}
.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
}
</style>
