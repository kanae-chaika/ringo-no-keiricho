<script setup lang="ts">
// 使い方の画面（要件定義.md 5.12、docs/design/Tsukaikata.dc.html）。操作説明書を兼ねる。
import { computed, ref, useTemplateRef } from 'vue'
import { usageSectionsOf } from '../components/usageGuide'
import UsagePhraseText from '../components/UsagePhraseText.vue'
import { useAppContext } from '../stores/appContext'

const { store, session } = useAppContext()

const sections = computed(() => {
  if (store.year.value === null) throw new Error('帳簿を開いていない')
  return usageSectionsOf(store.year.value)
})

// ほかの画面から項目を指定して開いたとき（事務手続の書類のリンク）は、その項目から出す
const selectedId = ref(session.takeRequestedUsageSectionId() ?? sections.value[0].id)
const selectedSection = computed(() => sections.value.find((section) => section.id === selectedId.value) ?? sections.value[0])

const article = useTemplateRef<HTMLElement>('article')

// 左の項目を押した回数。選んでいる項目をもう一度押したときも本文を作り直し、いちばん上から出す
const pressCount = ref(0)

function selectSection(id: string): void {
  selectedId.value = id
  pressCount.value += 1
}

// 項目を押したあとはフォーカスが左の項目にあるので、そのままではキーで本文が動かない
function onTocKeydown(event: KeyboardEvent): void {
  if (article.value === null || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
  const page = article.value.clientHeight * 0.9
  const distance = new Map([['ArrowDown', 40], ['ArrowUp', -40], ['PageDown', page], ['PageUp', -page]]).get(event.key)
  if (distance === undefined) return
  event.preventDefault()
  article.value.scrollBy({ top: distance })
}
</script>

<template>
  <div class="usage-page">
    <div class="head">
      <h1 class="title">使い方</h1>
      <div class="head-actions">
        <button type="button" class="b" @click="session.openPrint({ type: 'usage' })">印刷・PDF</button>
      </div>
    </div>
    <div class="layout">
      <!-- 画面の中の移動なので、リンクではなくボタンにする（AppMenu と同じ） -->
      <nav class="card toc" aria-label="使い方の項目" @keydown="onTocKeydown">
        <button
          v-for="section in sections"
          :key="section.id"
          type="button"
          class="toc-item"
          :class="{ on: selectedSection.id === section.id }"
          :aria-current="selectedSection.id === section.id ? 'true' : undefined"
          @click="selectSection(section.id)"
        >
          {{ section.heading }}
        </button>
      </nav>
      <!-- 項目を押すたびに作り直すので、本文のスクロール位置も先頭に戻る -->
      <article :key="`${selectedSection.id}-${pressCount}`" ref="article" class="card us">
        <section>
          <h2>{{ selectedSection.heading }}</h2>
          <template v-for="(block, blockIndex) in selectedSection.blocks" :key="blockIndex">
            <h3 v-if="block.type === 'subheading'">{{ block.text }}</h3>
            <p v-else-if="block.type === 'paragraph'"><UsagePhraseText :phrase="block.phrase" /></p>
            <component :is="block.type === 'numbered' ? 'ol' : 'ul'" v-else-if="block.type === 'numbered' || block.type === 'bulleted'">
              <li v-for="(item, itemIndex) in block.items" :key="itemIndex"><UsagePhraseText :phrase="item" /></li>
            </component>
            <table v-else>
              <tbody>
                <tr>
                  <th v-for="(label, labelIndex) in block.head" :key="labelIndex">{{ label }}</th>
                </tr>
                <tr v-for="(row, rowIndex) in block.rows" :key="rowIndex">
                  <td v-for="(cell, cellIndex) in row" :key="cellIndex"><UsagePhraseText :phrase="cell" /></td>
                </tr>
              </tbody>
            </table>
          </template>
        </section>
      </article>
    </div>
  </div>
</template>

<style scoped>
.usage-page {
  display: flex;
  flex: 1 1 0;
  flex-direction: column;
  min-height: 0;
  max-width: 900px;
}
.head {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}
.title {
  margin: 0 8px 0 0;
  font-size: 20px;
  font-weight: 700;
}
.head-actions {
  margin-left: auto;
}
.layout {
  display: flex;
  flex: 1 1 0;
  min-height: 0;
  gap: 20px;
  align-items: flex-start;
}
.card {
  max-width: none;
  max-height: 100%;
  overflow: auto;
}
/* 見本の .toc */
.toc {
  flex: 0 0 210px;
  padding: 8px;
  box-sizing: border-box;
}
/* 見本の .toc button */
.toc-item {
  display: block;
  width: 100%;
  padding: 5px 10px;
  border: none;
  border-radius: 6px;
  background: none;
  font: inherit;
  text-align: left;
  color: var(--gray-text);
  cursor: pointer;
}
.toc-item:hover {
  background: var(--gray-hover);
}
.toc-item:focus {
  outline-color: var(--purple-text);
}
.toc-item.on {
  background: var(--purple-pale);
  color: var(--purple-text);
  font-weight: 700;
}
/* 見本の .us */
.us {
  flex: 1 1 0;
  min-width: 0;
  padding: 4px 24px 20px;
  box-sizing: border-box;
  line-height: 1.8;
}
.us section {
  padding: 16px 0 14px;
}
.us h2 {
  margin: 0 0 6px;
  font-size: 16px;
  font-weight: 700;
}
.us h3 {
  margin: 12px 0 2px;
  font-size: 13px;
  font-weight: 700;
}
.us p {
  width: auto;
  min-width: 0;
  margin: 4px 0;
}
.us ul,
.us ol {
  margin: 4px 0;
  padding-left: 22px;
}
.us li {
  margin: 2px 0;
}
.us table {
  border-collapse: collapse;
  margin: 8px 0;
}
.us th {
  background: var(--gray-table-head);
  color: var(--gray-heading);
  font-size: 12px;
  font-weight: 500;
  text-align: left;
}
.us th,
.us td {
  padding: 5px 16px 5px 10px;
  border-bottom: 1px solid var(--gray-row-line);
}
</style>
