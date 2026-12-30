<script setup lang="ts">
// 事務手続の書類の説明の続き（使い方へのリンク。要件定義.md 5.11）。
// 書類の画面（ProceduresPage）と、書類が無いことを知らせる窓（ProcedureNoticeDialog）で、リンクを同じにする。文の初めだけ、置く側が渡す（窓では短くする）。
import { useAppContext } from '../stores/appContext'
import { DEDUCTION_SECTION_ID } from './usageGuide'

defineProps<{
  // 文の初め（「控除の種類と条件は、」など）
  lead: string
}>()

const { session } = useAppContext()
</script>

<template>
  <div>{{ lead }}使い方の<button type="button" class="link-button" @click="session.showUsageSection(DEDUCTION_SECTION_ID)">青色申告特別控除を受けるためには</button>にあります。</div>
</template>
