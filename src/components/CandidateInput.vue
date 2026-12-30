<script setup lang="ts">
// 候補から選ぶ欄（要件定義.md 4章「科目・補助科目・摘要の選び方」「キーの動き」、docs/design/Main.dc.html の候補、InputStates.dc.html の 2・3）。
// 出納帳・カード・振替伝票で共通に使う。候補の並び（よく使う順）は呼び出し側が core で決め、ここでは searchByKanaOrName で絞るだけ。
// tab は、選んでいる候補（空のままなら入る予定の値）を確定する。次の欄へ移すのは呼び出し側（行）が受け持つ。
import { computed, nextTick, onBeforeUnmount, ref, useId, watch } from 'vue'
import { searchByKanaOrName } from '@core/input'
import type { SubAccountPlacementQuestion, SubAccountPlacementTarget } from '@core/ledger'
import CandidateAddForm from './CandidateAddForm.vue'
import type { AccountFieldAlert } from './accountAlerts'
import { formatAmount } from './format'
import { isInAlertDialog, isLeavingKey, isScreenCommandKey, useHeldPress } from './heldText'
import type { HeldTextAction } from './heldText'
import { isComposingKey, keyLabel, markChoosingEnter } from './keyboard'
import { useSelectOnPress } from './selectOnPress'

// 候補の1つ。note は名前の後ろに小さく出す補足、total は右端に出す金額（どちらも、無ければ出さない。按分一括の補助科目の候補で使う）
export type CandidateItem = { id: string; kana: string; name: string; note?: string; total?: number }

// 候補に無い名前を、その場で足せる欄（補助科目）に渡すもの。title は足す欄の見出し。add は、足した候補か、断られた理由を返す。
// check は、足さずに、名前か KANA の欄だけを調べる（欄を離れたとき）。間違いが無ければ null
// placementOf は、足す前に、補助科目の無い行の入れる先を聞くか（要件定義.md 5.1）。断られる名前・KANA なら理由を、聞くことが無ければ placement が null。
// 聞いたときは、選んだ入れる先（target）を add に渡す
export type CandidateAdding = {
  title: string
  add: (name: string, kana: string, target?: SubAccountPlacementTarget) => { ok: true; item: CandidateItem } | { ok: false; alert: AccountFieldAlert }
  check: (field: 'name' | 'kana', text: string) => AccountFieldAlert | null
  placementOf: (name: string, kana: string) => { ok: true; placement: CandidatePlacement | null } | { ok: false; alert: AccountFieldAlert }
}

// 入れる先を聞く窓に出すもの
export type CandidatePlacement = { accountName: string; question: SubAccountPlacementQuestion }

const props = defineProps<{
  // 欄の名前（読み上げと、テストが欄を探すのに使う）
  label: string
  // 候補の種類（「勘定科目」など）。一覧の見出しに出す
  itemKind: string
  items: readonly CandidateItem[]
  // 空のまま tab を押したときに入る値（前の行の値）。薄い文字で見せる
  predicted: CandidateItem | null
  // 候補にない文字も入れてよい欄か（摘要）
  isFreeText: boolean
  // 欄に入ったら候補を開くか（補助科目）
  isListOpenedOnFocus: boolean
  // 理由の出ている欄か（赤い枠にする）
  hasError?: boolean
  // 候補に無い名前を足せるなら、その足し方（足せなければ null か省く）
  adding?: CandidateAdding | null
  // 候補から選んでいない文字が残ったまま離れようとしたときに、欄から離さない動き。離してよければ null か省く
  heldTextAction?: HeldTextAction | null
  // 初めの文字が、候補から選んでいない打ちかけの文字か（画面を移って戻ったとき）
  isInitialTextUnchosen?: boolean
  // 一覧の見出し。title は打っていないときの左の文字（省くと候補の種類）、aside は右の文字（省くと「よく使う順」）
  listHeading?: { title: string; aside: string }
}>()

const text = defineModel<string>({ required: true })
// fillPredicted は、空のまま tab を押して、入る予定の値を確定した（choose のすぐあとに届く）。
// refuse は、文字が残ったまま離れようとしたので、欄に留めた（heldTextAction が refuse のとき）
const emit = defineEmits<{ choose: [item: CandidateItem]; fillPredicted: []; refuse: [] }>()

// 候補の並びに一度に見せる候補の数（並びの高さの上限）。CSS の上限にも同じ値を渡す
const VISIBLE_OPTION_LIMIT = 8
// 欄の下に出すのに要る、見える候補の数。これだけ見えれば、並びを縮めて下に出す
const MIN_VISIBLE_OPTION_COUNT = 2
// 一覧と欄の間、一覧とウインドウの端の間（px）
const LIST_GAP = 4
const WINDOW_MARGIN = 4

const root = ref<HTMLElement | null>(null)
const input = ref<HTMLInputElement | null>(null)
const { onMousedown, onClick, focusAndSelect } = useSelectOnPress(input)
const popup = ref<HTMLElement | null>(null)
const listbox = ref<HTMLElement | null>(null)
const keys = ref<HTMLElement | null>(null)
// 空きが足りないので、キーの説明を省いているか
const areKeysHidden = ref(false)
// キーの説明の高さ（省いている間は測れないので、出ていたときの値を使う）
let keysHeight = 0
const isOpen = ref(false)
// 日本語の変換中か。変換の候補と重ならないよう、確定するまで一覧を出さない
const isComposing = ref(false)
// 選んでいる候補の位置。-1 は、どれも選んでいない
const highlight = ref(-1)
// 欄の文字が、候補から確定した値か（打ちかけの文字ではないか）
const isChosen = ref(text.value !== '' && !props.isInitialTextUnchosen)
// 候補に無い名前を足す欄（名前と KANA）を出しているか
const isAdding = ref(false)
const listStyle = ref<Record<string, string>>({})
// 置いた側の空きに一覧全体が入らないときだけ付ける、候補の並びの高さの上限。null は CSS の上限（候補8つ分）のまま
const listMaxHeight = ref<string | null>(null)
const optionsStyle = computed(() => ({
  '--visible-option-limit': String(VISIBLE_OPTION_LIMIT),
  '--kana-length': String(kanaLength.value),
  ...(listMaxHeight.value === null ? {} : { maxHeight: listMaxHeight.value }),
}))

// 確定した値が入っているときは、全件を出す（return で一覧を開いたとき、ほかの候補も選べるように）
const query = computed(() => (isChosen.value ? '' : text.value.trim()))
const filtered = computed(() => (query.value === '' ? [...props.items] : searchByKanaOrName(props.items, 'name', query.value)))
// KANA の列の幅を決めるための、いちばん長い KANA の文字数。絞り込みで幅が変わらないよう、全件で数える
const kanaLength = computed(() => Math.max(0, ...props.items.map((item) => item.kana.length)))
// 「＋「…」を追加」に出す名前。打った文字と同じ名前の候補があるときと、足せない欄では null
const addableName = computed(() =>
  props.adding == null || query.value === '' || props.items.some((item) => item.name === query.value) ? null : query.value,
)
// 選べる行の数（候補と、その下の「追加」）
const optionCount = computed(() => filtered.value.length + (addableName.value === null ? 0 : 1))
const isListShown = computed(() => isOpen.value && !isComposing.value && optionCount.value > 0)
const isPopupShown = computed(() => isListShown.value || isAdding.value)
const heading = computed(() => {
  if (query.value === '') return props.listHeading?.title ?? props.itemKind
  return `「${query.value}」に合う${props.itemKind}${filtered.value.length === 0 ? 'はありません' : ''}`
})

// 一覧と候補の id。入力の行には候補の欄が3つあるので、欄ごとに別の id にする
const listId = useId()
function optionId(index: number): string {
  return `${listId}-option-${index}`
}
// 選んでいる候補の id（読み上げで、どの候補を選んでいるかを欄から伝える）。一覧が出ていないか、どれも選んでいなければ属性を付けない（undefined）
const activeOptionId = computed(() =>
  isListShown.value && highlight.value >= 0 && highlight.value < optionCount.value ? optionId(highlight.value) : undefined,
)

function indexOfItem(target: CandidateItem | null): number {
  if (target === null) return -1
  return filtered.value.findIndex((item) => item.id === target.id && item.name === target.name)
}

// 一覧を開くときに選んでおく候補。空なら入る予定の値、確定した値ならその値、打ちかけの文字なら先頭（摘要は選ばない）
function initialHighlight(): number {
  if (text.value === '' && !isChosen.value) return indexOfItem(props.predicted)
  if (isChosen.value) return filtered.value.findIndex((item) => item.name === text.value)
  return props.isFreeText ? -1 : 0
}

function openList(): void {
  isOpen.value = true
  highlight.value = initialHighlight()
}

function closeList(): void {
  isOpen.value = false
}

function startAdding(): void {
  isAdding.value = true
  closeList()
}

// 足す欄を閉じて、元の欄に戻る。欄に戻ってから閉じる（フォーカスがどこにも無くなり、行を離れたことにならないように）
function stopAdding(): void {
  input.value?.focus()
  isAdding.value = false
  closeList()
}

// 文字が残っていて、欄から離さないか
const isHeld = computed(() => props.heldTextAction != null && !isChosen.value && text.value.trim() !== '')

// 文字が残ったまま離れようとしたとき。足せるなら足す欄を出し（return で足す・esc で欄に戻る）、足せないなら理由を出す
function hold(): void {
  if (isAdding.value) return
  if (props.heldTextAction === 'add') startAdding()
  else emit('refuse')
}

useHeldPress(root, isHeld, hold)

// 押す操作とキーのほかで、フォーカスが欄の外へ移ったとき。行を離れたことにせず、欄（足す欄）へ戻す
function onHeldFocusout(event: FocusEvent): void {
  if (!isHeld.value || event.target === document.activeElement || isInAlertDialog(event.relatedTarget)) return
  if (event.relatedTarget instanceof Node && root.value?.contains(event.relatedTarget) === true) return
  event.stopPropagation()
  hold()
  const field = event.target
  // 足す欄を出したときは、出した欄がフォーカスを受ける
  void nextTick(() => {
    if (field instanceof HTMLInputElement && field.isConnected && root.value?.contains(document.activeElement) !== true) field.focus()
  })
}

// 足す欄を出している間の、別の伝票・画面へ移るキー
function onPopupKeydown(event: KeyboardEvent): void {
  if (!isHeld.value || !isScreenCommandKey(event)) return
  event.preventDefault()
  event.stopPropagation()
}

function onAdded(item: CandidateItem): void {
  stopAdding()
  choose(item)
}

// 足す欄から、この欄の外へフォーカスが移ったら、足さずに閉じる（別のウインドウやアプリへ移っただけなら、開いたままにする）
function onPopupFocusout(event: FocusEvent): void {
  if (event.target === document.activeElement) return
  if (isHeld.value) {
    onHeldFocusout(event)
    return
  }
  if (!(event.relatedTarget instanceof Node) || root.value?.contains(event.relatedTarget) !== true) isAdding.value = false
}

// 足す欄の見出しや余白を押しても、入力している欄からフォーカスを外さない（どこにも無くなると、キーが効かなくなるため）
function onPopupMousedown(event: MouseEvent): void {
  if (!(event.target instanceof HTMLInputElement)) event.preventDefault()
}

// return で選んだ行。候補の下の「追加」なら、足す欄を出す。足す欄を出したら真
function chooseAt(index: number): boolean {
  const isAddingRow = index >= filtered.value.length
  if (isAddingRow) startAdding()
  else choose(filtered.value[index])
  return isAddingRow
}

function choose(item: CandidateItem): void {
  isChosen.value = true
  closeList()
  emit('choose', item)
}

function onInput(event: Event): void {
  const value = (event.target as HTMLInputElement).value
  text.value = value
  isChosen.value = false
  isOpen.value = value.trim() !== ''
  highlight.value = props.isFreeText ? -1 : 0
}

function onFocus(): void {
  // 足す欄を出したまま、この欄に戻ったら、足す欄を閉じる（残すと、次に離れようとしたときに、打ち直した文字で出し直せない）
  if (isAdding.value) isAdding.value = false
  else if (props.isListOpenedOnFocus) openList()
}

// tab で確定する候補。一覧で選んでいる候補 → 空のままなら入る予定の値 → 打ちかけの文字に合う先頭の候補（摘要を除く）
function candidateForTab(): CandidateItem | null {
  // 「追加」を選んでいるときは、確定するものが無い（打ち間違いの名前を足さないよう、tab では足さない）
  if (isListShown.value && highlight.value >= 0) return filtered.value[highlight.value] ?? null
  if (isChosen.value) return null
  if (text.value === '') return props.predicted
  if (props.isFreeText) return null
  return searchByKanaOrName(props.items, 'name', text.value.trim())[0] ?? null
}

function moveHighlight(step: number): void {
  const last = optionCount.value - 1
  highlight.value = Math.min(Math.max(highlight.value + step, 0), last)
}

function onKeydown(event: KeyboardEvent): void {
  // 日本語の変換中のキー（変換の確定の return など）は扱わない
  if (isComposingKey(event)) return
  if (isHeld.value && isLeavingKey(event, isListShown.value)) {
    // 行と画面へ伝えない（次の欄・行・画面へ移らせない）
    event.preventDefault()
    event.stopPropagation()
    hold()
    return
  }
  if (event.metaKey || event.ctrlKey || event.altKey) return
  switch (event.key) {
    case 'Tab': {
      // shift + tab で戻るときは、確定せずに戻る
      const item = event.shiftKey ? null : candidateForTab()
      const isPredicted = item !== null && text.value === '' && item.id === props.predicted?.id && item.name === props.predicted.name
      if (item !== null) choose(item)
      if (isPredicted) emit('fillPredicted')
      closeList()
      return
    }
    case 'Enter':
      event.preventDefault()
      if (isListShown.value && highlight.value >= 0) {
        markChoosingEnter(event)
        // 足す欄を出したときは、行へ伝えない（行は、return で欄から出るので）
        if (chooseAt(highlight.value)) event.stopPropagation()
      } else if (!isOpen.value) openList()
      return
    case 'Escape':
      if (!isOpen.value) return
      event.preventDefault()
      closeList()
      return
    case 'ArrowDown':
    case 'ArrowUp':
      // 一覧が閉じているときは、行のキー（↑・↓ で上下の行）に任せる
      if (!isListShown.value) return
      event.preventDefault()
      event.stopPropagation()
      moveHighlight(event.key === 'ArrowDown' ? 1 : -1)
      return
    case 'ArrowLeft':
    case 'ArrowRight':
      // 打ちかけの文字で候補を選んでいる間は、隣の欄へ移らない（選ぶ前の文字を残して離れないため）
      if (isListShown.value && !isChosen.value && !props.isFreeText && text.value !== '') event.stopPropagation()
      return
  }
}

// 一覧は画面に対して固定の位置で出す（表のカードのスクロールで切れないようにする）。
// 欄の真下に全部入らないときは、ウインドウの外に出て見えなくならないよう、候補の並びを縮める（それでも狭ければ、キーの説明を省く）。
// 上に出すと、上のタブや表が隠れるので、キーの説明を省いても候補が2つ見えないほど下が狭く、上のほうが広いときだけにする
function placeList(): void {
  if (input.value === null || popup.value === null) return
  const rect = input.value.getBoundingClientRect()
  const windowHeight = window.innerHeight
  if (listbox.value === null) {
    // 足す欄: 下に入らず、上のほうが広いときだけ、上に出す
    const below = windowHeight - rect.bottom - LIST_GAP - WINDOW_MARGIN
    listStyle.value =
      popup.value.offsetHeight <= below || below >= rect.top
        ? { top: `${rect.bottom + LIST_GAP}px`, left: `${rect.left}px` }
        : { bottom: `${windowHeight - rect.top + LIST_GAP}px`, left: `${rect.left}px` }
    return
  }
  // いま画面に出ているキーの説明の高さ（省いていれば0。areKeysHidden は、描き直す前は画面と違うことがあるので使わない）
  const shownKeysHeight = keys.value?.offsetHeight ?? 0
  if (shownKeysHeight > 0) keysHeight = shownKeysHeight
  // 見出し・キーの説明・枠の高さ（並びの外の部分）
  const fullChromeHeight = popup.value.offsetHeight - listbox.value.offsetHeight - shownKeysHeight + keysHeight
  const optionHeight = listbox.value.firstElementChild instanceof HTMLElement ? listbox.value.firstElementChild.offsetHeight : 0
  const wantedListHeight = Math.min(listbox.value.scrollHeight, optionHeight * VISIBLE_OPTION_LIMIT)
  const minListHeight = Math.min(wantedListHeight, optionHeight * MIN_VISIBLE_OPTION_COUNT)
  const spaceBelow = windowHeight - rect.bottom - LIST_GAP - WINDOW_MARGIN
  const spaceAbove = rect.top - LIST_GAP - WINDOW_MARGIN
  const isBelow = fullChromeHeight - keysHeight + minListHeight <= spaceBelow || spaceBelow >= spaceAbove
  const space = isBelow ? spaceBelow : spaceAbove
  areKeysHidden.value = fullChromeHeight + minListHeight > space
  const chromeHeight = areKeysHidden.value ? fullChromeHeight - keysHeight : fullChromeHeight
  // 上に出すときは下端を欄に付ける（候補の数が変わっても、欄から離れない）
  listStyle.value = isBelow
    ? { top: `${rect.bottom + LIST_GAP}px`, left: `${rect.left}px` }
    : { bottom: `${windowHeight - rect.top + LIST_GAP}px`, left: `${rect.left}px` }
  listMaxHeight.value = chromeHeight + wantedListHeight > space ? `${Math.max(space - chromeHeight, 0)}px` : null
}

// 選んでいる候補が、候補の並びの見えている範囲に入るよう、はみ出した分だけ並びをスクロールする。
// scrollIntoView は、外側のスクロールできる領域（画面の中身）まで動かすことがあるので使わない
function scrollToHighlight(): void {
  const option = listbox.value?.children[highlight.value]
  if (listbox.value === null || !(option instanceof HTMLElement)) return
  const top = option.offsetTop
  const bottom = top + option.offsetHeight
  if (top < listbox.value.scrollTop) listbox.value.scrollTop = top
  else if (bottom > listbox.value.scrollTop + listbox.value.clientHeight) listbox.value.scrollTop = bottom - listbox.value.clientHeight
}

// 一覧（足す欄）の高さを測るため、描いたあと（flush: 'post'）に置く
watch(
  [isPopupShown, isAdding],
  ([isShown]) => {
    if (isShown) {
      placeList()
      window.addEventListener('scroll', placeList, true)
      window.addEventListener('resize', placeList)
    } else {
      window.removeEventListener('scroll', placeList, true)
      window.removeEventListener('resize', placeList)
    }
  },
  { flush: 'post' },
)

// 開いたまま文字を変えると候補の数（一覧の高さ）が変わるので、置き直す
watch(
  filtered,
  () => {
    if (isListShown.value) placeList()
  },
  { flush: 'post' },
)

// 一覧を描いたあと（flush: 'post'）に、一覧を開いたとき、選んでいる候補を変えたとき、並びの見える高さが変わったときに合わせる
watch([isListShown, highlight, listMaxHeight], scrollToHighlight, { flush: 'post' })

onBeforeUnmount(() => {
  window.removeEventListener('scroll', placeList, true)
  window.removeEventListener('resize', placeList)
})

// 科目と補助科目は、欄に入ったら全部選ぶ。摘要は文の一部を直すことが多いので選ばない
defineExpose({ focus: () => (props.isFreeText ? input.value?.focus() : focusAndSelect()) })
</script>

<template>
  <div ref="root" class="candidate">
    <input
      ref="input"
      class="cell-input predicted-value"
      :class="{ 'has-error': hasError }"
      role="combobox"
      autocomplete="off"
      :aria-label="label"
      :aria-expanded="isListShown"
      :aria-controls="isListShown ? listId : undefined"
      :aria-activedescendant="activeOptionId"
      :value="text"
      :placeholder="predicted?.name ?? ''"
      @input="onInput"
      @compositionstart="isComposing = true"
      @compositionend="isComposing = false"
      @focus="onFocus"
      @blur="closeList"
      @focusout="onHeldFocusout"
      @mousedown="onMousedown"
      @click="isFreeText || onClick()"
      @keydown="onKeydown"
    />
    <!-- 欄のセルを押したときの動き（欄に入る）を起こさないよう、click は伝えない -->
    <div v-if="isAdding && adding != null" ref="popup" class="popup popup-frame" :style="listStyle" @focusout="onPopupFocusout" @keydown="onPopupKeydown" @mousedown="onPopupMousedown" @click.stop>
      <CandidateAddForm :item-kind="itemKind" :adding="adding" :initial-name="text.trim()" @added="onAdded" @cancel="stopAdding" />
    </div>
    <div v-else-if="isListShown" ref="popup" class="popup popup-frame" :style="listStyle" @click.stop>
      <div class="head">
        <span>{{ heading }}</span><span v-if="filtered.length > 0">{{ listHeading?.aside ?? 'よく使う順' }}</span>
      </div>
      <div :id="listId" ref="listbox" role="listbox" class="options" :style="optionsStyle" :aria-label="`${itemKind}の候補`">
        <!-- 押しても欄からフォーカスを外さないよう、mousedown で選ぶ -->
        <div
          v-for="(item, index) in filtered"
          :id="optionId(index)"
          :key="item.id"
          role="option"
          class="option"
          :class="{ selected: index === highlight }"
          :aria-selected="index === highlight"
          @mousedown.prevent="choose(item)"
        >
          <span class="kana">{{ item.kana }}</span><span class="name">{{ item.name }}</span>
          <span v-if="item.note !== undefined" class="note">{{ item.note }}</span>
          <span v-if="item.total !== undefined" class="total">{{ formatAmount(item.total) }}</span>
        </div>
        <div
          v-if="addableName !== null"
          :id="optionId(filtered.length)"
          role="option"
          class="option"
          :class="{ selected: highlight === filtered.length }"
          :aria-selected="highlight === filtered.length"
          @mousedown.prevent="startAdding"
        >
          <span class="name">＋「{{ addableName }}」を追加</span>
        </div>
      </div>
      <div v-show="!areKeysHidden" ref="keys" class="keys">
        <span v-if="highlight === filtered.length"><span class="k">{{ keyLabel('return') }}</span> 追加</span>
        <template v-else>
          <span><span class="k">{{ keyLabel('tab') }}</span> 確定して次へ</span>
          <span><span class="k">{{ keyLabel('return') }}</span> 確定</span>
        </template>
        <span><span class="k">{{ keyLabel('esc') }}</span> 閉じる</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
.popup {
  position: fixed;
  z-index: 10;
  width: 340px;
  box-shadow: 0 6px 18px var(--popup-shadow);
  overflow: hidden;
  white-space: normal;
  font-style: normal;
}
.head {
  display: flex;
  justify-content: space-between;
  padding: 6px 10px;
  font-size: 11px;
  color: var(--gray-muted);
  border-bottom: 1px solid var(--gray-row-line);
}
/* 候補の並びだけをスクロールする（見出しとキーの説明は動かさない）。
   高さの上限は、候補 --visible-option-limit 個分（候補1つは、行の高さ 1.5em と上下の余白 7px ずつ。数は script の VISIBLE_OPTION_LIMIT から渡す）。
   position は、候補の offsetTop の基準にするため */
.options {
  position: relative;
  max-height: calc((1.5em + 14px) * var(--visible-option-limit));
  overflow-y: auto;
}
.option {
  display: flex;
  gap: 10px;
  padding: 7px 10px;
  cursor: pointer;
}
.option.selected {
  background: var(--sky-pale);
}
.option.selected .name {
  font-weight: 700;
}
.kana {
  font-family: ui-monospace, Menlo, monospace;
  color: var(--gray-heading);
  /* 長い KANA が名前に重ならないよう、見本の幅（122px）まで広げ、入りきらない分は「…」にする */
  width: clamp(76px, calc(var(--kana-length) * 1ch), 122px);
  flex: none;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
/* 名前の後ろの補足と、右端の金額（按分一括の補助科目の候補。docs/design/Anbun.dc.html） */
.note {
  align-self: center;
  font-size: 11px;
  color: var(--gray-muted);
}
.total {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
}
.keys {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  padding: 6px 10px;
  font-size: 11px;
  color: var(--gray-muted);
  border-top: 1px solid var(--gray-row-line);
}
</style>
