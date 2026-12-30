<script setup lang="ts" generic="T extends string">
// 2つ以上のボタンから1つを選ぶ切り替え（Issue 旧#66。例: 「貸借対照表 / 損益計算書」）。ボタンをつないで並べ、選んでいるボタンを紫にする。
// 仕訳日記帳の並び順、総勘定元帳の元帳の種類、合計残高試算表の表示する帳票と並べ方、年間推移試算表の表示する帳票、データの取り込みの取り込み元と見出しの行で使う。
const { choices, label } = defineProps<{
  choices: readonly { value: T; label: string; isDisabled?: boolean; detail?: string }[]
  // グループの名前（aria-label）
  label: string
  canWrap?: boolean
  // つないだまま、幅が足りないときに折り返す
  wrapConnected?: boolean
}>()

const value = defineModel<T>({ required: true })
// 選んでいるボタンをもう一度押したときも送る
const emit = defineEmits<{ choose: [value: T] }>()

function choose(next: T): void {
  value.value = next
  emit('choose', next)
}
</script>

<template>
  <div v-if="canWrap" role="group" :aria-label="label" class="wrapped">
    <div v-for="item in choices" :key="item.value">
      <button type="button" class="b" :disabled="item.isDisabled" :aria-pressed="value === item.value" @click="choose(item.value)">{{ item.label }}</button>
      <small v-if="item.detail">{{ item.detail }}</small>
    </div>
  </div>
  <div v-else role="group" :aria-label="label" class="switch" :class="{ 'is-wrapping': wrapConnected }">
    <button v-for="item in choices" :key="item.value" type="button" class="b" :disabled="item.isDisabled" :aria-pressed="value === item.value ? 'true' : 'false'" @click="choose(item.value)">
      {{ item.label }}<small v-if="item.detail">{{ item.detail }}</small>
    </button>
  </div>
</template>

<style scoped>
.switch {
  display: flex;
}
.switch.is-wrapping {
  flex-wrap: wrap;
}
.switch .b {
  border-radius: 0;
}
.switch .b:first-child {
  border-radius: 6px 0 0 6px;
}
.switch .b:last-child {
  border-radius: 0 6px 6px 0;
}
.switch .b + .b {
  border-left: 0;
}
.wrapped .b[aria-pressed=true]:enabled,
.switch .b[aria-pressed='true'] {
  background: var(--purple-pale);
  border-color: var(--purple-mid);
  color: var(--purple-text);
  font-weight: 700;
}
.switch .b:focus {
  outline-color: var(--purple-text);
}
.switch:has(small) { gap: 8px; }
.switch:has(small) .b {
  flex: 1;
  border: 1px solid var(--gray-control-border);
  border-radius: 8px;
  text-align: left;
  padding: 8px 10px;
  white-space: normal;
  font-weight: 700;
}
.switch:has(small) .b[aria-pressed='true']:enabled {
  background: var(--purple-palest);
  border-color: var(--purple-text);
  box-shadow: 0 0 0 1px var(--purple-text);
}
.wrapped { display: flex; flex-wrap: wrap; gap: 6px; }
.wrapped small { font-size: 11px; padding: 3px 2px 0; }
.wrapped .b:disabled, .switch:not(.is-wrapping) .b:disabled {
  color: var(--gray-muted);
  background: var(--gray-table-head);
}
small { display: block; font-size: 12px; font-weight: 400; color: var(--gray-heading); }
</style>
