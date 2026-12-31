<script setup lang="ts">
// 印刷・PDF の紙の1ページ（要件定義.md 5.9「印刷・PDF」、docs/design/Print.dc.html の .pp）。
// 大きさは A4（縦 210×296mm、横 297×209mm）で、余白は上下15mm・左右12mm。紙の大きさは mm で決める（表示の大きさを変えても変わらない）。
// 高さを 297mm・210mm ちょうどにすると、印刷で1ページごとに白いページが挟まるので、1mm 低くする（実機で試した結果）。
// 左上に帳票の名前、右上に事業所の名前、その下の行に期間（右端に印刷日）、表の見出しの行、本文、下の中央にページ番号。
// 事務手続の書類と使い方は、帳票の名前・事業所の名前・期間の行を出さず、印刷日を右上に出す。
// 印刷の画面は、この部品を、見本（1ページ）・行の高さを測る入れ物（全部の行を1ページに入れる）・印刷用のページ（全部）に使う。
// 測るために、本文に data-print-body、行に data-print-row を付ける。
import type { PaperOrientation } from '../storage/types'
import type { PaperColumn, PaperItem, PaperSegment } from './printPaper'

defineProps<{
  orientation: PaperOrientation
  title: string | null
  officeName: string | null
  periodLine: string | null
  printedDate: string | null
  columns: PaperColumn[] | null
  items: PaperItem[]
  emptyText: string | null
  pageNumber: string | null
}>()

function segmentClass(item: PaperSegment): Record<string, boolean> {
  return { bold: item.isBold, nowrap: item.isNoWrap, mark: item.isMark }
}
</script>

<template>
  <div class="sheet" :class="orientation" :style="columns === null ? undefined : { '--paper-columns': columns.map((column) => column.width).join(' ') }">
    <template v-if="title !== null || periodLine !== null">
      <div class="line">
        <div class="report">{{ title }}</div>
        <div v-if="officeName !== null" class="push">{{ officeName }}</div>
      </div>
      <div class="line period">
        <div>{{ periodLine }}</div>
        <div v-if="printedDate !== null" class="push">{{ printedDate }}</div>
      </div>
    </template>
    <div v-else-if="printedDate !== null" class="line">
      <div class="push">{{ printedDate }}</div>
    </div>
    <div v-if="columns !== null" class="paper-row table-head">
      <div v-for="(column, index) in columns" :key="index" :style="{ fontSize: column.fontSize }" :class="{ num: column.isNumber, apart: column.isApart }">{{ column.label }}</div>
    </div>
    <div class="body" data-print-body>
      <template v-for="(item, index) in items" :key="index">
        <div
          v-if="item.type === 'row'"
          class="paper-row"
          :class="{ total: item.isTotal, 'joined-previous': item.isJoinedToPrevious, 'joined-next': item.isJoinedToNext }"
          data-print-row
        >
          <div
            v-for="(cell, cellIndex) in item.cells"
            :key="cellIndex"
            :class="{ num: columns?.[cellIndex]?.isNumber, apart: columns?.[cellIndex]?.isApart }"
            :style="{ fontSize: columns?.[cellIndex]?.fontSize, gridColumn: cell.columnSpan === undefined ? undefined : `span ${cell.columnSpan}` }"
          >
            <template v-if="cell.type === 'text'">
              <template v-for="(part, partIndex) in cell.segments" :key="partIndex">
                <template v-if="partIndex > 0">{{ ' ' }}</template><span :class="segmentClass(part)">{{ part.text }}</span>
              </template>
            </template>
            <div v-else class="entry">
              <span class="nowrap">
                <span v-for="(part, partIndex) in cell.line.heading" :key="partIndex" :class="segmentClass(part)">{{ part.text }}</span>
              </span>
              <span>
                <template v-for="(part, partIndex) in cell.line.name" :key="partIndex">
                  <span :class="segmentClass(part)">{{ part.text }}</span><template v-if="part.isMark">{{ ' ' }}</template>
                </template>
              </span>
              <span class="num">
                <span v-for="(part, partIndex) in cell.line.amount" :key="partIndex" :class="segmentClass(part)">{{ part.text }}</span>
              </span>
            </div>
          </div>
        </div>
        <div v-else-if="item.type === 'title'" class="doc-title" data-print-row>
          <template v-for="(line, lineIndex) in item.lines" :key="line"><br v-if="lineIndex > 0" />{{ line }}</template>
        </div>
        <div v-else-if="item.type === 'office'" class="doc-office" data-print-row>{{ item.text }}</div>
        <div v-else-if="item.type === 'heading'" class="doc-heading" data-print-row>{{ item.text }}</div>
        <div v-else-if="item.type === 'subheading'" class="usage-subheading" data-print-row>{{ item.text }}</div>
        <div v-else-if="item.type === 'paragraph'" class="usage-text" data-print-row>
          <span v-for="(part, partIndex) in item.segments" :key="partIndex" :class="segmentClass(part)">{{ part.text }}</span>
        </div>
        <div v-else-if="item.type === 'listItem'" class="usage-list-item" data-print-row>
          <span>{{ item.marker }}</span>
          <span><span v-for="(part, partIndex) in item.segments" :key="partIndex" :class="segmentClass(part)">{{ part.text }}</span></span>
        </div>
        <div v-else-if="item.type === 'tableRow'" class="paper-row" :class="{ 'table-head': item.isHead }" :style="{ '--paper-columns': item.columns }" data-print-row>
          <div v-for="(cell, cellIndex) in item.cells" :key="cellIndex">
            <span v-for="(part, partIndex) in cell" :key="partIndex" :class="segmentClass(part)">{{ part.text }}</span>
          </div>
        </div>
        <!-- 空行は、文字が無いと高さが無くなるので、改行を1つ入れて1行分の高さを空ける -->
        <div v-else class="doc-text" data-print-row><br v-if="item.text === ''" />{{ item.text }}</div>
      </template>
      <div v-if="items.length === 0 && emptyText !== null" class="empty">{{ emptyText }}</div>
    </div>
    <div v-if="pageNumber !== null" class="page-number">{{ pageNumber }}</div>
  </div>
</template>

<style scoped>
/* 紙の上は白黒。画面の色は使わず、線と太字で区切る（見本の設計メモ） */
.sheet {
  width: 210mm;
  height: 296mm;
  padding: 15mm 12mm;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  background: var(--paper);
  color: var(--paper-text);
  font-size: 9pt;
  line-height: 1.45;
}
.sheet.landscape {
  width: 297mm;
  height: 209mm;
}
.line {
  display: flex;
  align-items: baseline;
  gap: 4mm;
}
.report {
  font-size: 13pt;
  font-weight: 700;
}
.push {
  margin-left: auto;
}
.period {
  padding: 0.5mm 0 3mm;
}
.paper-row {
  display: grid;
  grid-template-columns: var(--paper-columns);
  border-bottom: 0.5px solid var(--paper-line);
}
.paper-row > div {
  min-width: 0;
  padding: 0.8mm 1mm;
  overflow-wrap: anywhere;
}
.paper-row > .apart {
  padding-left: 7mm;
}
.table-head {
  border-top: 1px solid var(--paper-text);
  border-bottom: 1px solid var(--paper-text);
  font-weight: 700;
}
.total {
  font-weight: 700;
  border-bottom: 1px solid var(--paper-text);
}
/* 1つの項目（履歴1件）の中の行の間は、線と上下の余白を出さない */
.joined-next {
  border-bottom: none;
}
.joined-next > div {
  padding-bottom: 0;
}
.joined-previous > div {
  padding-top: 0;
}
/* 金額・番号は右にそろえ、折り返さない（省略もしない） */
.num {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.body {
  flex: 1 1 0;
  min-height: 0;
  overflow: hidden;
}
.bold {
  font-weight: 700;
}
.nowrap {
  white-space: nowrap;
}
/* 印（「訂正済」「決算整理」など）。枠で囲む */
.mark {
  border: 0.5px solid var(--paper-text);
  border-radius: 1mm;
  padding: 0 0.6mm;
  font-size: 7.5pt;
  font-weight: 400;
}
/* 変更前・変更後の1行（見出し・名前・金額） */
.entry {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr) auto;
  gap: 1.5mm;
}
.empty {
  padding: 2mm 1mm;
}
.page-number {
  padding-top: 3mm;
  text-align: center;
}
/* 事務手続の書類（画面の書類の見本と同じ並び）。行の間はページ分けで高さを足すので、margin ではなく padding で空ける */
.doc-title {
  padding-bottom: 5mm;
  font-size: 13pt;
  font-weight: 700;
  text-align: center;
}
.doc-office {
  text-align: right;
}
.doc-heading {
  padding-top: 5mm;
  font-weight: 700;
}
.doc-text {
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
/* 使い方。節の見出しは書類の見出し（.doc-heading）と同じ。小見出しも太字。リストは前に「1.」か「・」を付け、2行目からは文字の頭にそろえる */
.usage-subheading {
  padding-top: 2.5mm;
  font-weight: 700;
}
.usage-text {
  padding: 0.6mm 0;
  overflow-wrap: anywhere;
}
.usage-list-item {
  display: grid;
  grid-template-columns: 5mm minmax(0, 1fr);
  padding: 0.3mm 0;
  overflow-wrap: anywhere;
}
</style>
