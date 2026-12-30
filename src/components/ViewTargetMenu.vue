<script setup lang="ts">
import { computed, onMounted, shallowRef } from 'vue'
import { takenPlaceOf } from '@core/ledger'
import { useBookWindow } from '../stores/bookWindow'
import type { Catalog } from '../stores/ledgerLink'
import type { PageId } from '../stores/pages'
import type { ViewBook } from '../stores/yearFiles'
import { describeWindowFailure } from '../stores/errorText'
import ChoiceSwitch from './ChoiceSwitch.vue'
import PanePages from './PanePages.vue'

const { mode } = defineProps<{ mode: 'split' | 'window' }>()
const emit = defineEmits<{ close: [] }>()
const windowState = useBookWindow()
const catalog = shallowRef<Catalog>()
const choice = shallowRef('current')
const otherKey = shallowRef('')
const keyOf = (book: ViewBook) => JSON.stringify([book.folder, book.fileName])
const other = computed(() => catalog.value?.others.find(book => keyOf(book) === otherKey.value))
const periods = computed(() => {
  const books = catalog.value
  if (!books) return []
  return books.others.map(book => {
    const detail = reason(book)
    return { value: keyOf(book), label: periodLabel(book, books.current.year), detail, isDisabled: !!detail }
  })
})
const selected = computed(() => choice.value === 'current' ? catalog.value?.current : other.value)
function reason(book: ViewBook) {
  const place = takenPlaceOf(windowState.places.value, book)
  if (place === 'window') return '別ウインドウで開いています'
  if (place === 'split') return '並べて表示しています'
  return ''
}
const choices = computed(() => {
  const books = catalog.value
  if (!books) return []
  const taken = reason(books.current)
  return [
    { value: 'current', label: 'いま開いている帳簿', isDisabled: !!taken, detail: taken || books.current.year + '年（今期）の別の画面・閲覧のみ' },
    { value: 'other', label: '別の期の帳簿', isDisabled: !books.others.length, detail: '閲覧のみ' },
  ]
})
onMounted(async () => {
  try {
    const books = await windowState.catalog()
    catalog.value = books
    if (reason(books.current) && books.others.length) choice.value = 'other'
  } catch (error) {
    windowState.showFailure(describeWindowFailure(error))
    emit('close')
  }
})

function periodLabel(book: ViewBook, current: number) {
  const difference = current - book.year
  const suffix = difference === 1 ? '（前期）' : difference === 2 ? '（前々期）' : ''
  return book.year + '年' + suffix + (book.mark ?? '')
}

function choose(page: PageId) {
  const book = selected.value
  if (!book || reason(book)) return
  emit('close')
  void windowState.open(mode, { book, page, isCurrent: choice.value === 'current' })
}
</script>

<template>
  <div class="target">
    <b>{{ mode === 'split' ? '右に並べるもの' : '別ウインドウで開くもの' }}</b>
    <template v-if="catalog">
      <ChoiceSwitch v-model="choice" :choices="choices" label="帳簿" />
      <template v-if="choice === 'other'">
        <strong>どの期</strong>
        <ChoiceSwitch v-model="otherKey" :choices="periods" label="どの期" can-wrap />
      </template>
      <strong>どの画面</strong>
      <PanePages :is-disabled="!selected || !!reason(selected)" @choose="choose" />
    </template>
  </div>
</template>

<style scoped>
.target { padding: 8px; width: 370px; max-height: calc(100vh - 100px); overflow: auto; box-sizing: border-box; }
b { display: block; padding: 2px 4px 8px; }
strong { display: block; font-size: 12px; color: var(--gray-heading); padding: 12px 2px 5px; }
.screens { padding: 4px; border: 1px solid var(--gray-divider); border-radius: 8px; }
</style>
