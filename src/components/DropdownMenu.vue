<script setup lang="ts">
// 押すと下に一覧が開く選択（期間・勘定科目の絞り込み・履歴の日付・書き出し（CSV）・出納帳の追加）。要件定義.md 4章「キーの動き」。
// 開く・閉じる・esc・↑↓・外を押して閉じる・focus を戻す動きと、一覧の見た目をここにまとめる。
// 一覧の項目は、使う側が既定のスロットに置く（class="option" のボタン）。スロットには、閉じる操作（close）を渡す。
// 使う側が付けた属性（aria-label・disabled など）は、外枠ではなくボタンに付ける。
import { ref } from 'vue'
import DropdownMark from './DropdownMark.vue'
import { useMenuKeys } from './menuKeys'
import { useCloseOnOutsidePress } from './outsidePress'

defineOptions({ inheritAttrs: false })

const {
  hasMark = true,
  align = 'left',
  isAboveNotice = false,
} = defineProps<{
  // ボタンの文字
  toggleText?: string
  // ボタンの文字の右に「▾」を付けるか（出納帳の「＋」は付けない）
  hasMark?: boolean
  // 一覧をボタンの左端と右端のどちらにそろえて開くか（右端にあるボタンは右）
  align?: 'left' | 'right'
  // 画面の上に残る知らせ（DraftReviewNotice）より上に出すか
  isAboveNotice?: boolean
  // 一覧の読み上げ名
  listLabel?: string
}>()

// 開いているか。帳簿を開き直したときに閉じるなど、画面が閉じる必要があるときは v-model:is-open で持つ
const isOpen = defineModel<boolean>('isOpen', { default: false })

const toggle = ref<HTMLButtonElement | null>(null)
useCloseOnOutsidePress(isOpen, toggle)
useMenuKeys(isOpen, toggle)

// 一覧が開いていれば閉じる。focus は、ふつうはボタンへ戻す（focus のあった項目は一覧とともに消えるため）。
// 選んだあとにボタンが押せなくなることがあるときは、戻さない指定で呼ぶ
function close({ isFocusReturned = true }: { isFocusReturned?: boolean } = {}): void {
  if (!isOpen.value) return
  isOpen.value = false
  if (isFocusReturned) toggle.value?.focus()
}

function toggleList(): void {
  if (isOpen.value) close()
  else isOpen.value = true
}

// esc で一覧を閉じたときは、画面の esc（仕訳の検索の「元の画面へ戻る」）にさせないよう、既定の動作を止めた印を付ける。
// 閉じているときは止めない（画面の esc に任せる）
function closeByEscape(event: KeyboardEvent): void {
  if (!isOpen.value) return
  event.preventDefault()
  close()
}
</script>

<template>
  <div class="chooser" @keydown.esc="closeByEscape">
    <button ref="toggle" v-bind="$attrs" type="button" :class="['b', { toggle: hasMark }]" :aria-expanded="isOpen" @click="toggleList">
      <slot name="toggle">{{ toggleText }}</slot><DropdownMark v-if="hasMark" />
    </button>
    <div v-if="isOpen" role="menu" :aria-label="listLabel" class="popup-frame" :class="['list', { 'list-right': align === 'right', 'list-above-notice': isAboveNotice }]">
      <slot :close="close" />
    </div>
  </div>
</template>

<style scoped>
.toggle {
  display: inline-flex;
  align-items: center;
}
.chooser {
  position: relative;
}
.list {
  position: absolute;
  z-index: 4;
  top: calc(100% + 4px);
  left: 0;
  display: flex;
  flex-direction: column;
  min-width: 100%;
  padding: 4px;
  box-sizing: border-box;
}
/* ボタンが右端にあるとき（総勘定元帳の書き出し）は、右端にそろえて開く */
.list-right {
  left: auto;
  right: 0;
}
/* 画面の上に残る知らせより上に出す。 */
.list-above-notice {
  z-index: 6;
}
/* 選んでいる項目の枠の分を、全部の項目で透明の枠として取っておき、余白を 1px 引く。どの状態でも項目の大きさと文字の位置が同じになる */
.list :deep(.option) {
  border: 1px solid transparent;
  background: none;
  font: inherit;
  color: var(--gray-text);
  text-align: left;
  padding: 4px 9px;
  border-radius: 6px;
  white-space: nowrap;
  cursor: pointer;
}
.list :deep(.option:hover) {
  background: var(--gray-hover);
}
/* ↑↓ で今いる項目。共通のフォーカスの枠（base.css の button:focus）は出さず、マウスを乗せたときと同じ背景にする */
.list :deep(.option:focus) {
  outline: none;
  background: var(--gray-hover);
}
/* 選んでいる項目（出納帳の選んでいるタブと同じ色と枠）。今いるときも、この見た目のままにするため、:focus より後に置く */
.list :deep(.option[aria-checked='true']) {
  background: var(--purple-pale);
  border-color: var(--purple-mid);
  color: var(--purple-text);
  font-weight: 700;
}
/* 選べない項目（総勘定元帳で、勘定科目の一覧が空のときの「表示中の勘定科目」）。押せないボタン（base.css の .b:disabled）と同じ文字の色 */
.list :deep(.option:disabled) {
  color: var(--gray-muted);
  background: none;
  cursor: not-allowed;
}
</style>
