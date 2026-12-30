<script setup lang="ts">
// 表の下に出す、日付の欄のキーの案内（要件定義.md 4章）。出納帳と振替伝票で同じ。
import { computed } from 'vue'
import type { YearFile } from '@core/model'
import { useAppContext } from '../stores/appContext'

const { store, session } = useAppContext()
const year = computed(() => store.year.value as YearFile)

// 今日が帳簿の年度の中か。T（今日の日付）は年度の中のときだけ入るので、T の案内もそのときだけ出す
const isTodayInYear = computed(() => Number(session.today().slice(0, 4)) === year.value.year)
</script>

<template>
  <span>日付の欄で <template v-if="isTodayInYear"><span class="k">T</span> 今日 </template><span class="k">+</span> 翌日 <span class="k">-</span> 前日</span>
</template>
