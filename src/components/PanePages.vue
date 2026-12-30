<script setup lang="ts">
import { computed } from 'vue'
import { useAppContext } from '../stores/appContext'
import { PAGE_GROUPS, PANE_GROUPS, isPageShown, menuPageOf } from '../stores/pages'
import type { PageId } from '../stores/pages'

const props = defineProps<{ isDisabled?: boolean; current?: PageId }>()
const { store, session } = useAppContext()
const columns = computed(() => {
  const year = store.year.value
  const pages = props.current && session.canManageBook && year
    ? PAGE_GROUPS.map(group => ({ ...group, pages: group.pages.filter(page => isPageShown(page.id, year)) }))
    : PANE_GROUPS
  return [pages.slice(0, 2), pages.slice(2)]
})
defineEmits<{ choose: [page: PageId] }>()
</script>

<template>
  <div class="screens">
    <div v-for="(groups, i) in columns" :key="i">
      <template v-for="group in groups" :key="group.pages[0].id">
        <b v-if="group.title">{{ group.title }}</b>
        <button v-for="page in group.pages" :key="page.id" type="button" :role="current ? 'menuitemradio' : 'menuitem'" :disabled="isDisabled"
          class="option" :aria-checked="current ? menuPageOf(current) === page.id : undefined" @click="$emit('choose', page.id)">{{ page.name }}</button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.screens { display: flex; gap: 6px; }
.screens > div { flex: 1; }
.screens > div + div { border-left: 1px solid var(--gray-divider); padding-left: 4px; }
b { display: block; font-size: 11px; padding: 6px 10px 2px; color: var(--gray-heading); }
button { display: block; width: 100%; }
</style>
