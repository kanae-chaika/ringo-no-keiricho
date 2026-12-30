<script setup lang="ts">
// 帳簿の表（カードの中の、見出しの行と行の並び）。列の幅と見出しは画面ごとに渡す。
// 行は既定のスロットに、class="r book-row" の要素として置く（列の幅は --book-columns で揃う）。
// hasTableRoles を付けた画面（総勘定元帳）は、表・行・列の見出しの役割（role）を付ける。そのときは、スロットの行にも role="row"、欄に role="cell" を付ける。
import { computed } from 'vue'
import StickyTable from './StickyTable.vue'

export type BookColumn = {
  label: string
  // grid-template-columns の1列分（例: 'minmax(110px,146px)'）
  width: string
  isNumber: boolean
}

const { columns, hasTableRoles = false } = defineProps<{ columns: BookColumn[]; hasTableRoles?: boolean }>()

const columnsStyle = computed(() => ({ '--book-columns': columns.map((column) => column.width).join(' ') }))
</script>

<template>
  <StickyTable class="book" :style="columnsStyle" :role="hasTableRoles ? 'table' : undefined">
    <template #heading>
      <div class="r book-row h" :role="hasTableRoles ? 'row' : undefined">
        <div v-for="(column, index) in columns" :key="index" :class="{ n: column.isNumber }" :role="hasTableRoles ? 'columnheader' : undefined">{{ column.label }}</div>
      </div>
    </template>
    <slot />
  </StickyTable>
</template>
