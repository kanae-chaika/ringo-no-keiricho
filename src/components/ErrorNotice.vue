<script setup lang="ts">
// 画面の上に出す、赤い知らせ（docs/design/InputStates.dc.html の 8・18）。文と、押すと別の画面を開く下線付きの文字のボタンを並べる。ほかの形のボタンは、既定のスロットに置く。
// 帳票の画面の入力途中の行の知らせ（DraftVoucherNotice）、「行を見る」で開いた画面の残りの件数（DraftReviewNotice）、開始残高の貸借の知らせ（OpeningBalanceNotice）、
// 年度のフォルダの決まった名前でない JSON の知らせ（StrayJsonNotice）、取り消し・やり直しを断った理由（App）などで使う。
defineProps<{
  // 出す文。null なら知らせを出さない
  message: string | null
  // ボタンの文字。無ければボタンを出さない
  actionLabel?: string
}>()

const emit = defineEmits<{ action: [] }>()
</script>

<template>
  <!-- 外枠は、知らせが無いときも置いておく（読み上げの対象にするため） -->
  <div role="status">
    <div v-if="message !== null" class="notice">
      <span class="message">{{ message }}</span>
      <button v-if="actionLabel !== undefined" type="button" class="link-button action" @click="emit('action')">{{ actionLabel }}</button>
      <slot />
    </div>
  </div>
</template>

<style scoped>
.notice {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  margin-bottom: 10px;
  padding: 6px 10px;
  border-radius: 6px;
  background: var(--red-pale);
  color: var(--red-text);
  font-weight: 500;
}
/* 知らせの文字と同じ赤にする。マウスを乗せても紫にしない */
.action,
.action:hover {
  color: inherit;
}
</style>
