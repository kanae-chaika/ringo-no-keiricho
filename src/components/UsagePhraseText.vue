<script setup lang="ts">
// 使い方の文の1つ（文字・キーの札・薄い文字・画面へ移るリンクの並び）。段落・リストの項目・表の欄で使う
import { useAppContext } from '../stores/appContext'
import { keyLabel } from './keyboard'
import { isUsageKey, isUsageLink, isUsageNote } from './usageGuide'
import type { UsagePhrase } from './usageGuide'

defineProps<{ phrase: UsagePhrase }>()

const { session } = useAppContext()
</script>

<template>
  <template v-for="(part, partIndex) in phrase" :key="partIndex"
    ><span v-if="isUsageKey(part)" class="k">{{ keyLabel(part.key) }}</span><span v-else-if="isUsageNote(part)" class="hp">{{ part.note }}</span
    ><button v-else-if="isUsageLink(part)" type="button" class="link-button" @click="session.navigate(part.page)">{{ part.link }}</button
    ><template v-else>{{ part }}</template></template
  >
</template>
