<script setup lang="ts">
// アプリのアイコン（りんごと電卓、枠なし）。docs/design/IconColor.dc.html のアプリ内のアイコン。
defineProps<{ size: number }>()
</script>

<template>
  <svg :width="size" :height="size" viewBox="8 6 100 104" aria-hidden="true" class="logo">
    <g transform="translate(-13 -9) scale(0.95)">
      <path class="apple" d="M60 40 C52 31 33 33 29 52 C25 71 36 98 50 100 C55 101 57 98 60 98 C63 98 65 101 70 100 C84 98 95 71 91 52 C87 33 68 31 60 40 Z" />
      <path class="stem" d="M60 40 C60 31 63 25 68 21" stroke-width="4.5" stroke-linecap="round" />
      <path class="leaf" d="M67 29 C73 20 84 20 88 25 C84 33 73 34 67 29 Z" />
    </g>
    <rect class="calculator" x="57" y="47" width="46" height="60" rx="8" stroke-width="1.5" />
    <rect class="screen" x="62.5" y="53" width="35" height="12" rx="3" />
    <g class="key">
      <rect x="62.5" y="70" width="9" height="8" rx="2" />
      <rect x="75.5" y="70" width="9" height="8" rx="2" />
      <rect x="88.5" y="70" width="9" height="8" rx="2" />
      <rect x="62.5" y="81.5" width="9" height="8" rx="2" />
      <rect x="75.5" y="81.5" width="9" height="8" rx="2" />
      <rect x="88.5" y="81.5" width="9" height="8" rx="2" />
      <rect x="62.5" y="93" width="9" height="8" rx="2" />
      <rect x="75.5" y="93" width="9" height="8" rx="2" />
    </g>
    <rect class="key-accent" x="88.5" y="93" width="9" height="8" rx="2" />
  </svg>
</template>

<style scoped>
.logo {
  flex: none;
  display: block;
}
.apple {
  fill: var(--apple);
}
.leaf {
  fill: var(--icon-leaf);
}
.stem {
  fill: none;
  stroke: var(--apple);
}
.calculator {
  fill: var(--icon-calculator);
  stroke: var(--icon-calculator-edge);
}
.screen {
  fill: var(--icon-screen);
}
.key {
  fill: var(--icon-key);
}
.key-accent {
  fill: var(--icon-key-accent);
}
</style>
