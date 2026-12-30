<script setup lang="ts">
// 表示の大きさ（要件定義.md 3章「表示の大きさ」）。ヘッダーの右端のボタン（docs/design/Main.dc.html）と、押すと開く「－」「＋」「100%に戻す」（InputStates.dc.html の 15）。
// 作りは期間の選択（PeriodSelect）と同じ（トグルのボタン、もう一度押すか esc で閉じる）。「－」「＋」「100%に戻す」を押しても開いたまま。
// 大きさを変えると画面全体が拡大・縮小されるので、開いたところだけは打ち消して、開いたときの場所と、100%のときの大きさのまま動かさない
// （続けて押しても「－」「＋」がカーソルの下からずれないようにするため）。
// 段階と範囲は core（@core/input）が決め、ここでは store に頼むだけ。
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { canZoomIn, canZoomOut, isZoomPercent, ZOOM_PERCENT_STEP } from '@core/input'
import type { ZoomAction } from '@core/input'
import { useAppContext } from '../stores/appContext'
import DropdownMark from './DropdownMark.vue'
import { isComposingKey, keyLabel } from './keyboard'
import { useCloseOnOutsidePress } from './outsidePress'

const { store } = useAppContext()

const isOpen = ref(false)
const toggle = ref<HTMLButtonElement | null>(null)
useCloseOnOutsidePress(isOpen, toggle)

// 開いたところを出す場所。画面の上端と右端からの距離で、100%のときの px に直して持つ
const position = ref({ top: 0, right: 0 })
// ボタンと、開いたところの間（見本の 6px）
const PANEL_GAP_PX = 6

// 画面に今かかっている大きさ（%）。webview の倍率は、store の値より少し遅れて変わる。
// store の値で打ち消すと、倍率が届くまでの間だけ、開いたところが縮んだり広がったりして、ちらついて見える
const shownPercent = shallowRef(store.zoomPercent.value)
// 100%のときの画面の幅（CSS の px）。大きさを変えている間は動かさず、届いた倍率をここから求める
let baseWidth = 0
// 大きさを変えてから、倍率が届くのを待つ時間。過ぎたら store の値にそろえる
const ZOOM_ARRIVAL_MS = 500
let arrivalTimer: ReturnType<typeof setTimeout> | undefined

function settleShownZoom(): void {
  clearTimeout(arrivalTimer)
  arrivalTimer = undefined
  shownPercent.value = store.zoomPercent.value
  baseWidth = (window.innerWidth * shownPercent.value) / 100
}
settleShownZoom()

// 倍率が変わると、画面の幅が反比例して変わり、描き直す前に resize が届く。続けて押すと store は先へ進んでいるので、幅から今の段を求める。
// 大きさを変えていないときの resize は、ウインドウの幅の変化
function followShownZoom(): void {
  if (arrivalTimer === undefined) {
    settleShownZoom()
    return
  }
  const measured = (baseWidth / window.innerWidth) * 100
  const percent = Math.round(measured / ZOOM_PERCENT_STEP) * ZOOM_PERCENT_STEP
  // 段からずれていれば、待っている間にウインドウの幅を変えたもの。倍率は求められないので、そのままにする
  if (isZoomPercent(percent) && Math.abs(measured - percent) < 1) shownPercent.value = percent
}
window.addEventListener('resize', followShownZoom)
watch(store.zoomPercent, () => {
  clearTimeout(arrivalTimer)
  arrivalTimer = setTimeout(settleShownZoom, ZOOM_ARRIVAL_MS)
}, { flush: 'sync' })
onScopeDispose(() => {
  clearTimeout(arrivalTimer)
  window.removeEventListener('resize', followShownZoom)
})

// .panel の zoom は、場所（top・right）の長さにも掛かる。どちらも 100 ÷ 今の大きさ を掛けて打ち消すので、大きさを変えても画面の上では動かない
const panelStyle = computed(() => ({
  '--panel-zoom': String(100 / shownPercent.value),
  top: `${position.value.top}px`,
  right: `${position.value.right}px`,
}))

function togglePanel(): void {
  if (!isOpen.value && toggle.value !== null) {
    const rect = toggle.value.getBoundingClientRect()
    const scale = shownPercent.value / 100
    position.value = { top: rect.bottom * scale + PANEL_GAP_PX, right: (document.documentElement.clientWidth - rect.right) * scale }
  }
  isOpen.value = !isOpen.value
}

const label = computed(() => `${store.zoomPercent.value}%`)

// 開いている間の esc で閉じる。押しても入力の欄からカーソルを外さないので、欄にいるときの esc も受け取る（欄や画面の esc は動かさない）。
// 中のボタンに focus があれば、開いたところとともに消えるので、トグルへ戻す
function closeByEscape(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || isComposingKey(event)) return
  event.preventDefault()
  event.stopPropagation()
  isOpen.value = false
  if (toggle.value?.parentElement?.contains(document.activeElement) === true) toggle.value.focus()
}

function stopEscape(): void {
  window.removeEventListener('keydown', closeByEscape, true)
}

watch(isOpen, (opened) => {
  if (opened) window.addEventListener('keydown', closeByEscape, true)
  else stopEscape()
})
onScopeDispose(stopEscape)

// 書けなかったときの失敗は、ボタンの操作では扱えないので、ここで止めずに投げたままにする
function change(action: ZoomAction): void {
  void store.changeZoom(action)
}
</script>

<template>
  <!-- 押しても入力の欄からカーソルを外さず（mousedown）、出納帳に「表の外を押した」と伝えない（pointerdown）。
       入力中の行と開いた候補を、そのまま残して大きさを変えるため -->
  <div class="zoom" data-keeps-input @mousedown.prevent @pointerdown.stop>
    <button
      ref="toggle"
      type="button"
      class="b toggle"
      aria-label="表示の大きさ"
      title="表示の大きさ"
      :aria-expanded="isOpen"
      @click="togglePanel"
    >
      <svg class="icon" width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">
        <circle cx="6.75" cy="6.75" r="4.5" />
        <path d="M10.2 10.2l3.8 3.8M4.75 6.75h4M6.75 4.75v4" />
      </svg>
      {{ label }}<DropdownMark />
    </button>
    <div v-if="isOpen" role="group" aria-label="表示の大きさ" class="panel popup-frame" :style="panelStyle">
      <div class="steps">
        <button type="button" class="b step" aria-label="縮小" :disabled="!canZoomOut(store.zoomPercent.value)" @click="change('out')">－</button>
        <b class="percent">{{ label }}</b>
        <button type="button" class="b step" aria-label="拡大" :disabled="!canZoomIn(store.zoomPercent.value)" @click="change('in')">＋</button>
      </div>
      <div class="keys">
        <span>縮小 <span class="k">{{ keyLabel('⌘−') }}</span></span>
        <span>拡大 <span class="k">{{ keyLabel('⌘＋') }}</span></span>
      </div>
      <button type="button" class="reset" @click="change('reset')">
        <span>100%に戻す</span>
        <span class="k">{{ keyLabel('⌘0') }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.zoom {
  position: relative;
}
.toggle {
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
}
/* アイコンと文字の間（見本の gap 6px）。文字と ▾ の間は DropdownMark の margin-left */
.icon {
  flex: none;
  margin-right: 6px;
}
/* 見本では、ボタンの下に 6px あけて、右端をそろえて出す。場所（top・right）は開いたときに決める */
.panel {
  position: fixed;
  z-index: 4;
  zoom: var(--panel-zoom);
  box-sizing: border-box;
  width: 200px;
  padding: 12px;
}
.steps {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.step {
  font-size: 16px;
  line-height: 1;
  width: 36px;
  height: 32px;
  padding: 0;
}
/* 押せないボタンは mousedown を伝えず、押すと入力の欄からカーソルが外れる。押したことを外側の要素に受け取らせる */
.step:disabled {
  pointer-events: none;
}
.percent {
  font-size: 15px;
}
.keys {
  display: flex;
  justify-content: space-between;
  margin-top: 8px;
  font-size: 12px;
  color: var(--gray-heading);
}
/* 見本の段のまま（枠と地は付けない）。押せることは、カーソルの形で示す */
.reset {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
  border: none;
  border-top: 1px solid var(--gray-row-line);
  background: none;
  font: inherit;
  color: inherit;
  margin-top: 10px;
  padding: 10px 0 0;
  cursor: pointer;
}
</style>
