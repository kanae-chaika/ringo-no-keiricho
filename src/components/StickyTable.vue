<script setup lang="ts">
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue'

const heading = useTemplateRef<HTMLElement>('heading')
const body = useTemplateRef<HTMLElement>('body')
let observer: ResizeObserver | undefined

function syncScroll(): void {
  if (heading.value === null || body.value === null) return
  const { scrollLeft, scrollWidth } = body.value
  heading.value.style.setProperty('--table-scroll-width', `${scrollWidth}px`)
  heading.value.scrollLeft = scrollLeft
  body.value.style.setProperty('--table-scroll-left', `${scrollLeft}px`)
}

// 見出しの上で横にスワイプしたときも、表を動かす
function onHeadingWheel(event: WheelEvent): void {
  if (body.value === null || Math.abs(event.deltaX) <= Math.abs(event.deltaY)) return
  body.value.scrollLeft += event.deltaX
}

// マウスで押したことによるフォーカスか。押している途中で表が動くと、離した位置が押した所とずれるため、このときは動かさない
let isPressing = false
function onPress(): void {
  isPressing = true
  setTimeout(() => {
    isPressing = false
  })
}

function revealFocusedRow(event: FocusEvent): void {
  if (isPressing) return
  if (!(event.target instanceof HTMLElement) || heading.value === null || body.value === null) return
  const row = event.target.closest('.r') ?? event.target
  if (row.getBoundingClientRect().top < heading.value.getBoundingClientRect().bottom) {
    const left = body.value.scrollLeft
    row.scrollIntoView({ block: 'start', inline: 'nearest' })
    // 行の左端まで横に戻ると、フォーカスした欄が隠れることがある。
    if (body.value.scrollLeft !== left) {
      body.value.scrollLeft = left
      syncScroll()
    }
  }
}

onMounted(() => {
  const head = heading.value
  const rows = body.value
  if (head === null || rows === null) return

  const updateLayout = (): void => {
    rows.style.setProperty('--table-heading-height', `${head.offsetHeight}px`)
    syncScroll()
  }

  updateLayout()
  observer = new ResizeObserver(updateLayout)
  observer.observe(head)
  observer.observe(rows)
})

onBeforeUnmount(() => observer?.disconnect())
</script>

<template>
  <div class="card sticky-table">
    <div class="sticky-table-gap" aria-hidden="true"><div /></div>
    <div class="sticky-table-top" role="presentation">
      <div ref="heading" class="sticky-table-heading" role="presentation" @wheel.passive="onHeadingWheel">
        <slot name="heading" />
      </div>
    </div>
    <div ref="body" class="sticky-table-body" role="presentation" @scroll.passive="syncScroll" @mousedown.capture="onPress" @focusin="revealFocusedRow">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.sticky-table {
  --table-heading-gap: 6px;
  /* main の上の余白の分だけ上げ、ヘッダーの線（入力途中の行の知らせがあれば、その下）からすき間を空けて止める。 */
  --sticky-table-top: calc(var(--draft-review-height, 0px) - var(--content-padding-top, 0px) + var(--table-heading-gap));
  position: relative;
  /* 枠線は見出しと行の入れ物に付ける。ここに付けて見出しを重ねると、表示の大きさによる端数で、左右の端がずれる */
  border: 0;
}
/* 上に残る見出しの上のすき間に、表の行と枠線が見えないようにする塗り。
   表の外（すぐ上の文や札）を隠さないよう、表の外枠で切り取る。表示の大きさによる端数でのぞかないよう、すき間より2px高く、左右に1px広く塗る */
.sticky-table-gap {
  position: absolute;
  inset: 0 -1px;
  z-index: 3;
  clip-path: inset(0);
  pointer-events: none;
}
.sticky-table-gap > div {
  position: sticky;
  top: calc(var(--sticky-table-top) - var(--table-heading-gap) - 2px);
  height: calc(var(--table-heading-gap) + 12px);
  margin-top: calc(-1 * var(--table-heading-gap) - 2px);
  background: var(--gray-background);
}
/* 上に残る見出し。丸い角の外側を画面の地の色で塗り、後ろの行と枠線が角から見えないようにする */
.sticky-table-top {
  position: sticky;
  top: var(--sticky-table-top);
  z-index: 3;
  background: var(--gray-background);
  /* 表示の大きさによる端数で、表の左右の枠線がのぞかないようにする。上へは広げない（すぐ上の札が欠ける） */
  box-shadow: -1px 0 var(--gray-background), 1px 0 var(--gray-background);
}
.sticky-table-heading {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--gray-divider);
  border-bottom: 0;
  border-radius: var(--card-radius) var(--card-radius) 0 0;
  background: var(--gray-table-head);
}
/* 行が無い表は、見出しだけで横にスクロールできるようにする。 */
.sticky-table-top:has(+ .sticky-table-body:empty) > .sticky-table-heading {
  overflow-x: auto;
}
/* 金額などが列の幅をはみ出しても、見出しを行と同じ位置まで横に動かせるようにする。 */
.sticky-table-heading::after {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  width: var(--table-scroll-width, 0px);
  /* 高さが無いと、Mac のアプリ（WebKit）ではスクロールの幅に数えられない。 */
  height: 1px;
  pointer-events: none;
}
.sticky-table-body {
  overflow-x: auto;
  border: 1px solid var(--gray-divider);
  border-top: 0;
  border-radius: 0 0 var(--card-radius) var(--card-radius);
}
.sticky-table-body :deep(:is(.r, :focus)) {
  scroll-margin-top: calc(var(--table-heading-height, 0px) + var(--table-heading-gap));
}
/* ほかのカードの中に続けて置く表（総勘定元帳）。表のカードの枠は出さない。見出しの角も丸くしないので、上に残るときのすき間も空けない */
.sticky-table.in-card {
  --table-heading-gap: 0px;
  border-radius: 0 0 var(--card-radius) var(--card-radius);
  max-width: none;
}
.sticky-table.in-card > .sticky-table-gap {
  display: none;
}
.sticky-table.in-card > .sticky-table-top {
  box-shadow: none;
}
.sticky-table.in-card > .sticky-table-top > .sticky-table-heading {
  border: 0;
  border-radius: 0;
}
.sticky-table.in-card > .sticky-table-body {
  border: 0;
  border-radius: inherit;
}
</style>
