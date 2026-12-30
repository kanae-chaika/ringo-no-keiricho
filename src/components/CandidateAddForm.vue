<script setup lang="ts">
// 候補に無い補助科目を、入力の行の欄のすぐ下で足す欄（要件定義.md 4章「科目・補助科目・摘要の選び方」）。
// 勘定科目・補助科目の画面と同じく、名前と KANA を左右に並べる。return で足し、esc でやめる。
// 名前・KANA の欄を離れたときは、足さずに、その欄だけを調べて理由を出す（空の欄では出さない。打ち直すと、その欄の理由が消える）。
// 補助科目の無い行がある勘定科目に初めての補助科目を足すときは、入れる先を聞く窓をこの欄の中に出す（要件定義.md 5.1）。
import { computed, nextTick, onMounted, ref } from 'vue'
import type { SubAccountPlacementTarget } from '@core/ledger'
import type { AccountFieldAlert } from './accountAlerts'
import type { CandidateAdding, CandidateItem, CandidatePlacement } from './CandidateInput.vue'
import SubAccountPlacementDialog from './SubAccountPlacementDialog.vue'
import { vKanaInput } from './kanaInput'
import { isComposingKey, keyLabel, undoRedoKey } from './keyboard'
import { addingPlacementChoices } from './subAccountPlacementChoices'

const props = defineProps<{
  // 足すものの種類（「補助科目」）。欄の名前に使う
  itemKind: string
  adding: CandidateAdding
  // 候補の欄に打ってあった文字
  initialName: string
}>()

const emit = defineEmits<{ added: [item: CandidateItem]; cancel: [] }>()

const name = ref(props.initialName)
const kana = ref('')
// 欄ごとの理由（無ければ null）
const alerts = ref<Record<'name' | 'kana', AccountFieldAlert | null>>({ name: null, kana: null })
const shownAlerts = computed(() => [alerts.value.name, alerts.value.kana].filter((alert) => alert !== null))
const nameInput = ref<HTMLInputElement | null>(null)
const kanaInput = ref<HTMLInputElement | null>(null)

// 補助科目の無い行の入れる先を聞いている間の、窓に出すもの（要件定義.md 5.1）
const placement = ref<(CandidatePlacement & { name: string; kana: string }) | null>(null)

function showAlert(alert: AccountFieldAlert): void {
  // 足す欄には、名前と KANA の欄しか無い（開始残高は0で足す）
  const field = alert.field === 'name' ? 'name' : 'kana'
  alerts.value[field] = alert
  if (field === 'name') nameInput.value?.focus()
  else kanaInput.value?.focus()
}

function add(addName: string, addKana: string, target?: SubAccountPlacementTarget): void {
  const result = props.adding.add(addName, addKana, target)
  if (result.ok) emit('added', result.item)
  else showAlert(result.alert)
}

// 足す。補助科目の無い行がある勘定科目なら、先に入れる先を聞く（決まりに合わない名前・KANA では聞かずに理由を出す）
function submit(): void {
  if (placement.value !== null) return
  const addName = name.value.trim()
  const addKana = kana.value.trim()
  const asked = props.adding.placementOf(addName, addKana)
  if (!asked.ok) showAlert(asked.alert)
  else if (asked.placement !== null) placement.value = { ...asked.placement, name: addName, kana: addKana }
  else add(addName, addKana)
}

// 入れる先を選んだとき。窓を閉じて、フォーカスが足す欄へ戻ってから足す（足すと、この欄が閉じて候補の欄へ戻るため）
async function choosePlacement(target: SubAccountPlacementTarget): Promise<void> {
  const pending = placement.value
  if (pending === null) return
  placement.value = null
  await nextTick()
  add(pending.name, pending.kana, target)
}

// 欄を離れたとき。足さずに、その欄だけを調べる
function checkField(field: 'name' | 'kana'): void {
  const text = (field === 'name' ? name.value : kana.value).trim()
  alerts.value[field] = text === '' ? null : props.adding.check(field, text)
}

// 欄のキーは、行（次の欄・上下の行へ移る）と画面（取り消し・行の削除）に伝えない
function onKeydown(event: KeyboardEvent): void {
  if (undoRedoKey(event) !== null || event.key === 'Backspace' || !event.metaKey) event.stopPropagation()
  if (isComposingKey(event) || event.metaKey || event.ctrlKey || event.altKey) return
  if (event.key === 'Tab') {
    // 名前と KANA の間だけを移る
    event.preventDefault()
    const next = event.target === nameInput.value ? kanaInput.value : nameInput.value
    next?.focus()
    next?.select()
  } else if (event.key === 'Enter') {
    event.preventDefault()
    // 候補の「追加」を選んだ return の押し続けで、中身を確かめる前に足さない
    if (!event.repeat) submit()
  } else if (event.key === 'Escape') {
    event.preventDefault()
    emit('cancel')
  }
}

onMounted(() => kanaInput.value?.focus())
</script>

<template>
  <div @keydown="onKeydown">
    <div class="title">{{ adding.title }}</div>
    <div class="fields">
      <input
        ref="nameInput"
        v-model="name"
        class="cell-input"
        :class="{ 'has-error': alerts.name !== null }"
        :aria-label="`追加する${itemKind}の名前`"
        placeholder="名前"
        autocomplete="off"
        @input="alerts.name = null"
        @blur="checkField('name')"
      />
      <input
        ref="kanaInput"
        v-model="kana"
        v-kana-input
        class="cell-input"
        :class="{ 'has-error': alerts.kana !== null }"
        :aria-label="`追加する${itemKind}のKANA（入力用）`"
        placeholder="KANA（入力用）"
        autocomplete="off"
        @input="alerts.kana = null"
        @blur="checkField('kana')"
      />
    </div>
    <div v-for="alert in shownAlerts" :key="alert.field" role="alert" class="alert error-text">{{ alert.message }}</div>
    <div class="keys">
      <span><span class="k">{{ keyLabel('return') }}</span> 追加して選ぶ</span>
      <span><span class="k">{{ keyLabel('esc') }}</span> やめる</span>
    </div>
    <!-- 「やめる」・esc では足さず、打った名前を欄に残す -->
    <SubAccountPlacementDialog
      v-if="placement !== null"
      :account-name="placement.accountName"
      :question="placement.question"
      :choices="addingPlacementChoices(placement.name)"
      @choose="choosePlacement"
      @cancel="placement = null"
    />
  </div>
</template>

<style scoped>
.title {
  padding: 6px 10px;
  font-size: 11px;
  color: var(--gray-muted);
  border-bottom: 1px solid var(--gray-row-line);
}
.fields {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  padding: 8px 10px;
}
.alert {
  padding: 0 10px 8px;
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
