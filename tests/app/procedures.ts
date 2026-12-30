// 事務手続の書類の画面と、書類が無いことを知らせる窓のテストで使う、用意と要素の探し方。
import { flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { parseOfficeFile, serializeOfficeFile } from '@core/io'
import type { OfficeFile, Procedure } from '@core/model'
import type { LedgerStorage } from '../../src/storage/types'
import { click, clickableByName, compact, textOf } from './mountApp'

// get で得た要素（exists を持たない DOMWrapper）。
type Found<T extends Element> = Omit<DOMWrapper<T>, 'exists'>
// 文字や値を入れる欄
type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement

export const PAGE_NAME = '事務手続の書類'
export const FROM_LABEL = 'いつから適用するか'
export const OPERATOR_LABEL = '担当者（帳簿を入力する人）'
export const DEADLINE_LABEL = '入力の期限'
export const LOCATION_LABEL = '帳簿の保存場所'
export const OTHER_LABEL = 'その他（空欄でもよい）'
export const FIX = '修正'
export const NEXT = '次の書類を作る'
export const PAST_HEADING = '過去の書類'
export const BACK_TO_LATEST = '最新の書類に戻る'
export const SAVED_MARK = '保存済み'
export const LATE_NOTICE =
  '年分の青色申告特別控除が、最高額（75万円）にならないかもしれません。最高額の控除には、この書類などを1月1日からそろえておく必要があります。過ぎてから作った場合に受けられるかは、税務署に確かめてください。'
export const DOCUMENT_TITLE = '国税関係帳簿に係る電子計算機処理に関する事務手続を明らかにした書類'

// 保存先の office.json を読み、core/io の検査に通す。
export async function readOfficeFile(storage: LedgerStorage, folder: string): Promise<OfficeFile> {
  const parsed = parseOfficeFile(await storage.readText(folder, 'office.json'))
  if (!parsed.ok) throw new Error(`office.json が検査に通らない: ${JSON.stringify(parsed.issues)}`)
  return parsed.value
}

// 保存先の office.json の書類を入れ替える（App を出す前の用意）。
export async function writeProcedures(storage: LedgerStorage, folder: string, procedures: Procedure[]): Promise<void> {
  const office = await readOfficeFile(storage, folder)
  await storage.saveText(folder, 'office.json', serializeOfficeFile({ ...office, procedures }), 'd_aaaaaaaaaaaa')
}

// 書類に入れる内容の入力欄（form）。
export function procedureForm(wrapper: VueWrapper): Found<Element> {
  return wrapper.get('main').get('form[aria-label="書類に入れる内容"]')
}

// 入力欄（form）を出しているか。
export function isFormShown(wrapper: VueWrapper): boolean {
  return wrapper.get('main').find('form[aria-label="書類に入れる内容"]').exists()
}

// 保存したあとの、文字だけの内容。
export function savedContent(wrapper: VueWrapper): string {
  return textOf(wrapper.get('main').get('[aria-label="保存した内容"]'))
}

// 「修正」「次の書類を作る」を押して、入力欄を開く。
export async function startEditing(wrapper: VueWrapper, name: typeof FIX | typeof NEXT): Promise<void> {
  await click(clickableByName(wrapper.get('main'), name))
  await flushPromises()
}

// ラベルの文字がちょうど一致する入力欄（label の for で探す）。
export function fieldByLabel(wrapper: VueWrapper, label: string): Found<Field> {
  const labels = procedureForm(wrapper)
    .findAll('label')
    .filter((item) => textOf(item) === compact(label))
  if (labels.length !== 1) throw new Error(`「${label}」というラベルが${labels.length}個ある（1個のはず）`)
  const id = labels[0].attributes('for')
  if (id === undefined) throw new Error(`「${label}」のラベルに for が無い`)
  return wrapper.get<Field>(`[id="${id}"]`)
}

// 「その他（自由記入）」を選んだときに出る、入力の期限を書く欄。ラベルの付いた4つの欄（適用する日・担当者・保存場所・その他）のほかの、文字を打つ欄。
// 無ければ null。2つ以上あれば失敗させる。
export function freeDeadlineField(wrapper: VueWrapper): DOMWrapper<HTMLInputElement | HTMLTextAreaElement> | null {
  const labeled = new Set([FROM_LABEL, OPERATOR_LABEL, LOCATION_LABEL, OTHER_LABEL].map((label) => fieldByLabel(wrapper, label).element))
  const found = procedureForm(wrapper)
    .findAll<HTMLInputElement | HTMLTextAreaElement>('input:not([type="radio"]):not([type="checkbox"]), textarea')
    .filter((item) => !labeled.has(item.element))
  if (found.length > 1) throw new Error(`入力の期限を書く欄が${found.length}個ある（1個のはず）`)
  return found[0] ?? null
}

// 書類の見本。
export function documentPreview(wrapper: VueWrapper): Found<Element> {
  return wrapper.get('main').get('[aria-label="書類の見本"]')
}

// 「過去の書類」の見出し。出ていなければ undefined
function pastHeading(wrapper: VueWrapper): DOMWrapper<Element> | undefined {
  return wrapper.get('main').findAll('h2').find((item) => textOf(item) === PAST_HEADING)
}

export function hasPastSection(wrapper: VueWrapper): boolean {
  return pastHeading(wrapper) !== undefined
}

// 「過去の書類」の一覧（見出しの付いた section）。
export function pastSection(wrapper: VueWrapper): Found<Element> {
  const heading = pastHeading(wrapper)
  if (heading === undefined) throw new Error('「過去の書類」が無い')
  return wrapper.get(`section[aria-labelledby="${heading.attributes('id')}"]`)
}

// 「過去の書類」に並ぶ書類（「Y年M月D日から」）の名前。
export function pastNames(wrapper: VueWrapper): string[] {
  return pastSection(wrapper)
    .findAll('button')
    .map((item) => textOf(item))
}

// 「過去の書類」で選んでいる書類の名前。選んでいなければ null
export function selectedPastName(wrapper: VueWrapper): string | null {
  if (!hasPastSection(wrapper)) return null
  const pressed = pastSection(wrapper).findAll('button[aria-pressed="true"]')
  if (pressed.length > 1) throw new Error(`選んでいる書類が${pressed.length}個ある（1個まで）`)
  return pressed.length === 0 ? null : textOf(pressed[0])
}

// 書類が無いことを知らせる窓。開いていなければ null（<dialog> なら open のときだけ開いているとみなす）。
// 窓は App の外（body の直下）に出すこともあるので、document から探す。
export function openNoticeDialog(): HTMLElement | null {
  const found = [...document.querySelectorAll<HTMLElement>('[role="alertdialog"]')].filter(
    (item) => item.tagName !== 'DIALOG' || item.hasAttribute('open'),
  )
  if (found.length > 1) throw new Error(`開いている窓が${found.length}個ある（1個のはず）`)
  return found[0] ?? null
}

// 窓の中の、名前がちょうど一致するボタンを押す。
export async function clickInDialog(dialog: HTMLElement, name: string): Promise<void> {
  const buttons = [...dialog.querySelectorAll('button')].filter((item) => compact(item.textContent ?? '') === compact(name))
  if (buttons.length !== 1) throw new Error(`窓に「${name}」のボタンが${buttons.length}個ある（1個のはず）`)
  buttons[0].click()
  await flushPromises()
}
