<script setup lang="ts">
import { useAppContext } from '../stores/appContext'
import AccountsPage from '../pages/AccountsPage.vue'
import AllocationPage from '../pages/AllocationPage.vue'
import AssetsPage from '../pages/AssetsPage.vue'
import CardPage from '../pages/CardPage.vue'
import CardSettingPage from '../pages/CardSettingPage.vue'
import CashbookPage from '../pages/CashbookPage.vue'
import DescriptionsPage from '../pages/DescriptionsPage.vue'
import JournalPage from '../pages/JournalPage.vue'
import GeneralLedgerPage from '../pages/GeneralLedgerPage.vue'
import ImportPage from '../pages/ImportPage.vue'
import JournalSearchPage from '../pages/JournalSearchPage.vue'
import OfficeNamePage from '../pages/OfficeNamePage.vue'
import ProceduresPage from '../pages/ProceduresPage.vue'
import RevisionHistoryPage from '../pages/RevisionHistoryPage.vue'
import SubAccountBalancesPage from '../pages/SubAccountBalancesPage.vue'
import TransferVoucherPage from '../pages/TransferVoucherPage.vue'
import TrialBalancePage from '../pages/TrialBalancePage.vue'
import UsagePage from '../pages/UsagePage.vue'
import YearlyTrendPage from '../pages/YearlyTrendPage.vue'
import YearsPage from '../pages/YearsPage.vue'

const { session } = useAppContext()
</script>

<template>
  <CashbookPage v-if="session.history.current.value === 'cashbook'" :key="session.pageRequestCount.value" />
  <CardPage v-else-if="session.history.current.value === 'card'" :key="session.pageRequestCount.value" />
  <CardSettingPage v-else-if="session.history.current.value === 'cardSetting'" :key="session.pageRequestCount.value" />
  <TransferVoucherPage v-else-if="session.history.current.value === 'transfer'" :key="session.pageRequestCount.value" />
  <AllocationPage v-else-if="session.history.current.value === 'allocation'" />
  <AssetsPage v-else-if="session.history.current.value === 'assets'" />
  <OfficeNamePage v-else-if="session.history.current.value === 'officeName'" />
  <AccountsPage v-else-if="session.history.current.value === 'accounts'" />
  <DescriptionsPage v-else-if="session.history.current.value === 'descriptions'" />
  <YearsPage v-else-if="session.history.current.value === 'years'" />
  <ProceduresPage v-else-if="session.history.current.value === 'procedures'" />
  <RevisionHistoryPage v-else-if="session.history.current.value === 'revisionHistory'" :key="session.pageRequestCount.value" />
  <JournalPage v-else-if="session.history.current.value === 'journal'" />
  <GeneralLedgerPage v-else-if="session.history.current.value === 'generalLedger'" />
  <SubAccountBalancesPage v-else-if="session.history.current.value === 'subAccountBalances'" />
  <TrialBalancePage v-else-if="session.history.current.value === 'trialBalance'" />
  <YearlyTrendPage v-else-if="session.history.current.value === 'yearlyTrend'" />
  <UsagePage v-else-if="session.history.current.value === 'usage'" :key="session.pageRequestCount.value" />
  <JournalSearchPage v-else-if="session.history.current.value === 'search'" :key="session.searchRequestCount.value" />
  <ImportPage v-else-if="session.history.current.value === 'import'" />
</template>
