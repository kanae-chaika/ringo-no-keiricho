<script setup lang="ts">
// 補助科目のある勘定科目に、補助科目の無い行が残っている間、出納帳の画面の上に出す知らせ（要件定義.md 5.1「補助科目の無い行」）。
// 「補助科目に入れる」で、今ある補助科目と「その他」から入れる先を選ぶ窓を出し、選んだ補助科目に全部の行を入れる。入れると消える。
// 確定済みの年度では、文だけを出す（帳簿を変えられないため）。知らせは勘定科目ごとに1つ。
// 入れたら、入れた勘定科目を置く側へ知らせる（伝票を指定して開いた出納帳が、その伝票の行を出すため）。
import { computed, ref, watch } from 'vue'
import { listSubAccountRowChoices, listSubAccountRowNotices } from '@core/ledger'
import type { SubAccountRowNotice } from '@core/ledger'
import { useAppContext } from '../stores/appContext'
import ErrorNotice from './ErrorNotice.vue'
import SubAccountPlacementDialog from './SubAccountPlacementDialog.vue'
import { rowPlacementChoices, rowPlacementTargetOf } from './subAccountPlacementChoices'

const props = defineProps<{ requestedAccountIds: readonly string[] | undefined }>()
const emit = defineEmits<{ placed: [accountId: string] }>()

const { store } = useAppContext()

const year = computed(() => store.year.value)
const notices = computed(() => (year.value === null ? [] : listSubAccountRowNotices(year.value)))
// 確定済みの年度と、閲覧のみで開いた帳簿では、文だけを出す
const isLedgerLocked = computed(() => !store.canEditLedger.value)

// 入れる先を聞いている知らせ（窓を出す）
const asking = ref<SubAccountRowNotice | null>(null)
const choices = computed(() => (asking.value === null || year.value === null ? [] : rowPlacementChoices(listSubAccountRowChoices(year.value, asking.value.accountId))))

// 窓を出したまま帳簿を開き直した・別の帳簿に切り替えたときに、前の帳簿の窓を残さない（答えが、開いた帳簿に入らないように）
watch(
  store.openedCount,
  () => {
    asking.value = null
  },
  { flush: 'sync' },
)

function messageOf(notice: SubAccountRowNotice): string {
  const message = `${notice.accountName}に、補助科目の無い行が${notice.rowCount}件あります`
  return props.requestedAccountIds?.includes(notice.accountId) ? `${message}。開いた伝票の行も、この中にあります。` : message
}

function choose(key: string): void {
  const notice = asking.value
  asking.value = null
  if (notice === null) return
  const result = store.placeRowsWithoutSubAccount(notice.accountId, rowPlacementTargetOf(key))
  if (!result.ok) throw new Error(`補助科目の無い行を補助科目に入れられない: ${result.reason}`)
  emit('placed', notice.accountId)
}
</script>

<template>
  <!-- 知らせが無いときも、外枠を1つ置いておく（読み上げの対象にするため） -->
  <ErrorNotice v-if="notices.length === 0" :message="null" />
  <ErrorNotice
    v-for="notice in notices"
    :key="notice.accountId"
    :message="messageOf(notice)"
    :action-label="isLedgerLocked ? undefined : '補助科目に入れる'"
    @action="asking = notice"
  />
  <!-- 窓は、中身の幅（.mw）の外に置く（表の外の要素を表の幅にそろえる決まりが、窓に掛からないようにする） -->
  <Teleport to="body">
    <SubAccountPlacementDialog
      v-if="asking !== null"
      :account-name="asking.accountName"
      :question="{ rowCount: asking.rowCount, opening: 0 }"
      :choices="choices"
      @choose="choose"
      @cancel="asking = null"
    />
  </Teleport>
</template>
