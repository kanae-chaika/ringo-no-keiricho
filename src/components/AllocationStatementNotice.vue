<script setup lang="ts">
// 帳票の見出しの行の下に出す、「未確定 今の時点の金額」の印と文（要件定義.md 5.5）。
// 確定する前と、確定を解除している間だけ出す。登録が無く、前の按分の伝票も残っていない年度（none）と、確定済みでは出さない。
import { computed } from 'vue'
import { useAppContext } from '../stores/appContext'
import AllocationBadge from './AllocationBadge.vue'
import { allocationStatementMessage, isAllocationPending } from './allocationAlerts'

const { store } = useAppContext()
const state = computed(() => (isAllocationPending(store.allocationState.value) ? store.allocationState.value : null))
</script>

<template>
  <div v-if="state !== null" class="statement-notice">
    <AllocationBadge />
    <span class="text">{{ allocationStatementMessage(state) }}</span>
  </div>
</template>

<style scoped>
.statement-notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 8px;
  margin-bottom: 10px;
}
.text {
  font-size: 12px;
}
</style>
