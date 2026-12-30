// 訂正・削除の履歴に残る削除をするときに出す、確認の窓（Issue 旧#30、要件定義.md 4章、docs/design/InputStates.dc.html の16）の
// テストで使う、窓の探し方と押し方。窓は事務手続の書類が無いときの窓と同じ部品なので、探し方は procedures.ts のものを使う。
import { expect } from 'vitest'
import { compact } from './mountApp'
import { clickInDialog, openNoticeDialog } from './procedures'

export const DELETE_DESCRIPTION = '削除したことは、訂正・削除の履歴に残ります。'
export const VOUCHER_TITLE = 'この伝票を削除しますか？'
export const LINE_TITLE = 'この行を削除しますか？'

// 開いている確認の窓。開いていなければ失敗させる。
export function requireDeleteDialog(): HTMLElement {
  const dialog = openNoticeDialog()
  if (dialog === null) throw new Error('削除の確認の窓が出ていない')
  return dialog
}

// 窓の見出し（aria-labelledby が指す要素）の文字（空白を除く）
export function dialogTitle(dialog: HTMLElement): string {
  const id = dialog.getAttribute('aria-labelledby')
  if (id === null) throw new Error('窓に aria-labelledby が無い')
  const title = document.getElementById(id)
  if (title === null || !dialog.contains(title)) throw new Error('aria-labelledby が窓の中の要素を指していない')
  return compact(title.textContent ?? '')
}

// 窓のボタンの名前（並び順）
export function dialogButtonNames(dialog: HTMLElement): string[] {
  return [...dialog.querySelectorAll('button')].map((item) => compact(item.textContent ?? ''))
}

// 窓の見出し・説明・ボタンが Issue の「窓の形」のとおりか。role・見出し・説明・ボタンの順を確かめる。
// 説明は、訂正・削除の履歴に残る削除のもの。履歴に残らない削除（開始残高が0円の勘定科目・補助科目）では、その説明を渡す。
export function expectDeleteDialogForm(dialog: HTMLElement, title: string, description: string = DELETE_DESCRIPTION): void {
  expect({
    role: dialog.getAttribute('role'),
    title: dialogTitle(dialog),
    hasDescription: compact(dialog.textContent ?? '').includes(compact(description)),
    buttons: dialogButtonNames(dialog),
  }).toEqual({ role: 'alertdialog', title: compact(title), hasDescription: true, buttons: ['やめる', '削除'] })
}

// 窓の「削除」を押す
export async function confirmDelete(): Promise<void> {
  await clickInDialog(requireDeleteDialog(), '削除')
}

// 窓の「やめる」を押す
export async function cancelDelete(): Promise<void> {
  await clickInDialog(requireDeleteDialog(), 'やめる')
}

// いまフォーカスのある、窓のボタンの名前
export function focusedButtonName(): string {
  const focused = document.activeElement
  if (!(focused instanceof HTMLButtonElement) || !requireDeleteDialog().contains(focused)) throw new Error('窓のボタンにフォーカスが無い')
  return compact(focused.textContent ?? '')
}

// 窓の「やめる」にフォーカスを置く（tab で移したときと同じ）
export function focusCancelButton(): void {
  const button = [...requireDeleteDialog().querySelectorAll('button')].find((item) => compact(item.textContent ?? '') === 'やめる')
  if (button === undefined) throw new Error('窓に「やめる」のボタンが無い')
  button.focus()
}
