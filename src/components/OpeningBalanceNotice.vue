<script setup lang="ts">
// 開始残高の貸借が合っていない間、帳簿を開いているすべての画面の中身のいちばん上に出す知らせ（要件定義.md 5.8・6章、docs/design/InputStates.dc.html の 18）。
// 「勘定科目を見る」で、勘定科目・補助科目の画面を開く。その画面を出している間は、ボタンを出さない（文は出す）。合えば消える。
import { computed } from 'vue'
import { useAppContext } from '../stores/appContext'
import ErrorNotice from './ErrorNotice.vue'
import { formatAmount } from './format'

const { store, session } = useAppContext()

const message = computed(() => {
  const summary = store.openingBalance.value
  return summary === null || summary.isBalanced ? null : `開始残高の貸借が合っていません（差額 ${formatAmount(summary.difference)}）`
})

const isAccountsPage = computed(() => session.history.current.value === 'accounts')
</script>

<template>
  <ErrorNotice :message="message" :action-label="isAccountsPage ? undefined : '勘定科目を見る'" @action="session.navigate('accounts')" />
</template>
