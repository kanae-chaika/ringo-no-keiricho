// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { DOMWrapper, VueWrapper } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'
import { isAssetAccount } from '@core/closing'
import { formatDateTime } from '../../src/stores/dateTime'
import type { LedgerStore } from '../../src/stores/ledger'
import { addAsset, assetOf, cameraValues, depreciationVouchersOf, laptopValues, updateAsset } from './assets'
import { settingField, settingForm } from './cardPage'
import { alertTexts, press } from './cashbookInput'
import { DELETE_DESCRIPTION, cancelDelete, confirmDelete, dialogButtonNames, requireDeleteDialog } from './deleteConfirm'
import { click, clickableByName, compact, firstMissingInOrder, hasClickable, textOf, tableBodyOfHeading } from './mountApp'
import { clickInDialog, openNoticeDialog } from './procedures'
import { accountByName, createFilledBook, createYearsStorage, mainOf, mountBook, openWith, openYearOf, settle, setupWorkStore } from './yearsPage'

enableAutoUnmount(afterEach)

// Issue 旧#58 資産管理台帳の画面（要件定義.md 5.7、docs/design/Daicho.dc.html、docs/design/InputStates.dc.html の13・14、人の回答で決まったこと）。
// メニューから画面を出し、入力欄に入れて、表・仕訳の表・帳簿で確かめる。帳簿は架空のもの（2026年。今日は 2027-01-10）。
// 金額の計算の境界は tests/closing-depreciation.test.ts、store の決まりは tests/app/ledger-assets.test.ts で確かめる。
// 式の元: https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/2106.htm （国税庁 タックスアンサー No.2106）

const YEAR = 2026
const PAGE_NAME = '資産管理台帳'
const ADD = '＋ 減価償却する資産を追加'
const ASSET_COLUMNS = ['資産の名前', '', '取得日', '取得価額', '償却方法', '耐用年数', '償却率', '期首の帳簿価額', '今期の償却費', '事業割合', '経費に入る額', '期末の帳簿価額']
const JOURNAL_COLUMNS = ['日付', '借方', '金額', '貸方', '金額', '摘要']
const JOURNAL_NOTE = '資産を追加すると、12月31日の仕訳として自動で帳簿に入ります。'
const OPENING_LABEL = '期首の帳簿価額'
const OPENING_RANGE_MESSAGE = '期首の帳簿価額は、1円から取得価額までの数字で入れてください'
const TOO_OLD_MESSAGE = '2007年4月1日より前に取得した資産は、登録できません'

type Prepare = (work: LedgerStore, equipment: string) => Promise<string | void> | string | void

// 架空の帳簿（2026年）を作り、用意（prepare）をしてから、資産管理台帳を出す。
// prepare が年度のフォルダの場所を返したときは、その帳簿（翌年の帳簿）を開く
async function mountAssetsPage(prepare: Prepare = () => undefined) {
  const target = createYearsStorage()
  const work = await setupWorkStore(target.storage, () => new Date('2027-01-09T09:30:00+09:00'))
  const folder = await createFilledBook(work, { year: YEAR })
  const equipment = accountByName(openYearOf(work), '工具器具備品').id
  const prepared = await prepare(work, equipment)
  await work.flushSaves()
  const mounted = await mountBook(target.storage, typeof prepared === 'string' ? prepared : folder, '2027-01-10T09:30:00+09:00')
  await click(clickableByName(mounted.wrapper.get('nav'), PAGE_NAME))
  return { ...target, ...mounted, folder, equipment }
}

// 資産の勘定科目を全部、「表示」から外す
function hideAssetAccounts(work: LedgerStore): void {
  for (const account of openYearOf(work).accounts.filter((item) => isAssetAccount(item))) {
    expect(work.changeAccounts({ type: 'setVisible', id: account.id, isVisible: false })).toEqual({ ok: true })
  }
}

// 見出しの行（cells の文字が labels と同じ行）。表が出ていなければ undefined
function headerRow(wrapper: VueWrapper, labels: readonly string[]): DOMWrapper<Element> | undefined {
  return mainOf(wrapper)
    .findAll('*')
    .find((item) => {
      const cells = Array.from(item.element.children)
      return cells.length === labels.length && cells.every((cell, index) => compact(cell.textContent ?? '') === labels[index])
    })
}

// 見出しの行に続く、表の行のセルの文字
function rowsAfterHeader(wrapper: VueWrapper, labels: readonly string[]): string[][] {
  const header = headerRow(wrapper, labels)
  if (header === undefined) throw new Error(`見出しの行（${labels.join('・')}）がない`)
  const rows: string[][] = []
  for (let row = tableBodyOfHeading(header.element).firstElementChild; row !== null; row = row.nextElementSibling) {
    rows.push(Array.from(row.children).map((cell) => compact(cell.textContent ?? '')))
  }
  return rows
}

// 資産の表の行（合計の行を除く）と、合計の行
function assetRows(wrapper: VueWrapper): string[][] {
  return rowsAfterHeader(wrapper, ASSET_COLUMNS).filter((cells) => cells[0] !== '合計')
}

function totalRow(wrapper: VueWrapper): string[] {
  const found = rowsAfterHeader(wrapper, ASSET_COLUMNS).filter((cells) => cells[0] === '合計')
  if (found.length !== 1) throw new Error(`合計の行が${found.length}個ある（1個のはず）`)
  return found[0]
}

function journalRows(wrapper: VueWrapper): string[][] {
  return rowsAfterHeader(wrapper, JOURNAL_COLUMNS)
}

const isFormOpen = (wrapper: VueWrapper): boolean => mainOf(wrapper).find('form').exists()
const input = (wrapper: VueWrapper, label: string) => settingField<HTMLInputElement>(wrapper, label)
const select = (wrapper: VueWrapper, label: string) => settingField<HTMLSelectElement>(wrapper, label)
// その名前の欄が、入力欄にあるか（settingField と同じ探し方。label の for か aria-label）
function hasField(wrapper: VueWrapper, label: string): boolean {
  const form = settingForm(wrapper)
  return form.findAll('input, select').some((field) => {
    const id = field.attributes('id')
    const name = field.attributes('aria-label') ?? (id !== undefined && form.find(`label[for="${id}"]`).exists() ? form.get(`label[for="${id}"]`).text() : '')
    return compact(name) === compact(label)
  })
}
// 金額の欄の値（カンマを除く）
const amountIn = (wrapper: VueWrapper, label: string): string => input(wrapper, label).element.value.replace(/,/g, '')
const formText = (wrapper: VueWrapper): string => textOf(settingForm(wrapper))
const isDisabled = (button: DOMWrapper<Element>): boolean => button.attributes('disabled') !== undefined

// 選択肢の文字が、その文字で始まるものを選ぶ（資産の種類は「カメラ（5年）」のように、名前のあとに年数が付く）
async function choose(wrapper: VueWrapper, label: string, startsWith: string): Promise<void> {
  const field = select(wrapper, label)
  const options = field.findAll('option').filter((option) => compact(option.text()).startsWith(compact(startsWith)))
  if (options.length !== 1) throw new Error(`「${label}」に、「${startsWith}」で始まる選択肢が${options.length}個ある（1個のはず）`)
  await field.setValue(options[0].element.value)
}

// 左のメニューで画面を移る
async function moveTo(wrapper: VueWrapper, page: string): Promise<void> {
  await click(clickableByName(wrapper.get('nav'), page))
}

async function openAddForm(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(mainOf(wrapper), ADD))
}

async function openEditForm(wrapper: VueWrapper, name: string): Promise<void> {
  await click(clickableByName(mainOf(wrapper), `${name}を修正`))
}

async function pressInForm(wrapper: VueWrapper, store: LedgerStore, name: string): Promise<void> {
  await click(clickableByName(settingForm(wrapper), name))
  await settle(store)
}

// 追加の入力欄に、年度の中（5/20）に取得した 360,000円のカメラ（5年）・事業割合80% を入れる（docs/design/InputStates.dc.html の13）
async function fillCamera(wrapper: VueWrapper, name = 'デジタルカメラ'): Promise<void> {
  await input(wrapper, '資産の名前').setValue(name)
  await choose(wrapper, '勘定科目', '工具器具備品')
  await input(wrapper, '取得日').setValue('5/20')
  await input(wrapper, '取得価額').setValue('360000')
  await choose(wrapper, '資産の種類', 'カメラ')
  await input(wrapper, '事業割合').setValue('80')
}

// 追加の入力欄に、年度より前（2025/4/10）に取得した 240,000円のパソコン（4年）・事業割合90% を入れる
async function fillLaptop(wrapper: VueWrapper): Promise<void> {
  await input(wrapper, '資産の名前').setValue('ノートパソコン')
  await choose(wrapper, '勘定科目', '工具器具備品')
  await input(wrapper, '取得日').setValue('2025/4/10')
  await input(wrapper, '取得価額').setValue('240000')
  await choose(wrapper, '資産の種類', 'パソコン')
  await input(wrapper, '事業割合').setValue('90')
}

// 資産が無く、入力できるとき: 初めの値の入力欄だけが出ていて、エラーは無い
function expectOnlyEmptyForm(wrapper: VueWrapper): void {
  const main = mainOf(wrapper)
  expect(main.get('h1').text()).toBe(PAGE_NAME)
  expect(textOf(main)).toContain('減価償却する資産の一覧です。')
  expect(main.findAll('button').map((button) => textOf(button))).toEqual(['追加'])
  expect([headerRow(wrapper, ASSET_COLUMNS), headerRow(wrapper, JOURNAL_COLUMNS)]).toEqual([undefined, undefined])
  expect(textOf(main)).not.toContain('減価償却の仕訳')
  expect(textOf(main)).not.toContain(compact(JOURNAL_NOTE))

  expect(settingForm(wrapper).attributes('aria-label')).toBe('減価償却する資産を追加')
  expect(['資産の名前', '取得日', '取得価額', '耐用年数', '事業割合'].map((label) => input(wrapper, label).element.value)).toEqual(['', '', '', '', '100'])
  for (const label of ['勘定科目', '資産の種類']) {
    expect([select(wrapper, label).element.value, select(wrapper, label).findAll('option')[0].text()]).toEqual(['', '選んでください'])
  }
  expect(alertTexts(wrapper)).toEqual([])
  expect(main.findAll('.has-error, [aria-invalid="true"]')).toHaveLength(0)
}

// 資産が無く、入力できないとき: 題名と説明のほかは「資産はまだありません」だけ
function expectOnlyEmptyMessage(wrapper: VueWrapper): void {
  expect(textOf(mainOf(wrapper))).toBe(compact(`${PAGE_NAME}減価償却する資産の一覧です。資産はまだありません`))
  expect(isFormOpen(wrapper)).toBe(false)
}

const CAMERA_ROW = ['デジタルカメラ', '修正', '2026/5/20', '360,000', '定額法', '5', '0.200', '360,000', '48,000', '80%', '38,400', '312,000']
const CAMERA_JOURNAL = [
  ['12/31決算整理', '減価償却費', '38,400', '工具器具備品', '48,000', 'デジタルカメラ'],
  ['', '事業主貸', '9,600', '', '', ''],
]

describe('資産管理台帳を出す', () => {
  it('資産が無いときは、メニューから出すと、初めの値の入力欄だけを出す。カーソルは欄に入れず、エラーも出さない', async () => {
    const { wrapper, store } = await mountAssetsPage()

    expectOnlyEmptyForm(wrapper)
    expect(settingForm(wrapper).element.contains(document.activeElement)).toBe(false)
  })

  it('資産が無い確定済みの年度では「資産はまだありません」だけを出し、画面を開いたまま確定を取り消すと入力欄、確定すると文に替わる', async () => {
    const { wrapper, store } = await mountAssetsPage(async (work) => {
      expect(await work.closeYear()).toEqual({ ok: true })
    })
    expectOnlyEmptyMessage(wrapper)

    expect(await store.reopenYear()).toEqual({ ok: true })
    await settle(store)
    expectOnlyEmptyForm(wrapper)

    expect(await store.closeYear()).toEqual({ ok: true })
    await settle(store)
    expectOnlyEmptyMessage(wrapper)
  })

  it('資産が無い帳簿を閲覧のみで開いたときも、「資産はまだありません」だけを出す', async () => {
    const { wrapper, store, session, storage, folder } = await mountAssetsPage()
    // いったんはじめの画面に戻り（自分の印を消す）、ほかの端末の新しい印を置いてから、閲覧のみで開き直す
    session.showStart()
    await settle(store)
    // 画面の時計は呼ぶたびに1分進むので、印が古い（5分より前）と扱われないよう、今より後の時刻にする
    const lockedAt = formatDateTime(new Date('2027-01-10T23:00:00+09:00'))
    const otherLock = { deviceId: 'd_bbbbbbbbbbbb', deviceName: null, openedAt: lockedAt, heartbeatAt: lockedAt }
    await storage.saveText(folder, 'locks/d_bbbbbbbbbbbb.json', `${JSON.stringify(otherLock)}\n`, 'd_bbbbbbbbbbbb')
    const opening = session.openBook(folder)
    await flushPromises()
    const lockDialog = openNoticeDialog()
    if (lockDialog === null) throw new Error('ほかのパソコンで開いているときの窓が出ていない')
    await clickInDialog(lockDialog, '閲覧のみで開く')
    await opening
    await flushPromises()
    expect([store.isReadOnly.value, openYearOf(store).status]).toEqual([true, 'open'])

    await click(clickableByName(wrapper.get('nav'), PAGE_NAME))

    expectOnlyEmptyMessage(wrapper)
  })

  it('画面を出したまま別の帳簿に切り替わると、打ちかけの値と理由を残さず、切り替えた先の初めの値の入力欄を出す', async () => {
    let other = ''
    const { wrapper, store } = await mountAssetsPage(async (work) => {
      other = await createFilledBook(work, { year: YEAR, officeName: '架空の別の事業所' })
    })
    await fillCamera(wrapper)
    await input(wrapper, '資産の名前').setValue('')
    await pressInForm(wrapper, store, '追加')
    expect(alertTexts(wrapper)).toEqual(['名前を入れてください'])

    await openWith(store, other)
    await settle(store)

    expectOnlyEmptyForm(wrapper)
  })

  it('登録してある資産を、表の12列と合計の行、仕訳の表に出す', async () => {
    const { wrapper } = await mountAssetsPage((work, equipment) => {
      addAsset(work, laptopValues({ equipment }))
      addAsset(work, cameraValues({ equipment }))
    })

    expect(assetRows(wrapper)).toEqual([['ノートパソコン', '修正', '2025/4/10', '240,000', '定額法', '4', '0.250', '195,000', '60,000', '90%', '54,000', '135,000'], CAMERA_ROW])
    // 合計: 取得価額・期首の帳簿価額・今期の償却費・経費に入る額・期末の帳簿価額
    expect(totalRow(wrapper)).toEqual(['合計', '', '', '600,000', '', '', '', '555,000', '108,000', '', '92,400', '447,000'])
    expect(journalRows(wrapper)).toEqual([['12/31決算整理', '減価償却費', '54,000', '工具器具備品', '60,000', 'ノートパソコン'], ['', '事業主貸', '6,000', '', '', ''], ...CAMERA_JOURNAL])
  })
})

describe('資産を追加する', () => {
  it('入力欄では、資産の種類で耐用年数と償却率が入り、今期の償却費と経費に入る額がすぐ出る', async () => {
    const { wrapper } = await mountAssetsPage()

    expect(select(wrapper, '償却方法').findAll('option').map((option) => option.text())).toEqual(['定額法'])
    expect(select(wrapper, '勘定科目').findAll('option').map((option) => option.text())).toEqual(expect.arrayContaining(['工具器具備品', '車両運搬具', '建物']))
    expect(select(wrapper, '勘定科目').findAll('option').map((option) => option.text())).not.toContain('減価償却累計額')
    // 追加の入力欄には、削除のボタンを出さない
    expect(hasClickable(settingForm(wrapper), 'この資産を削除')).toBe(false)

    await fillCamera(wrapper)

    expect(input(wrapper, '耐用年数').element.value).toBe('5')
    expect(formText(wrapper)).toContain('償却率0.200')
    expect(formText(wrapper)).toContain(compact('今期の償却費 48,000円（5月から12月の8か月分）'))
    expect(formText(wrapper)).toContain(compact('経費に入る額 38,400円'))
    // 取得日が年度の中の資産には、期首の帳簿価額の欄を出さない
    expect(hasField(wrapper, OPENING_LABEL)).toBe(false)

    // 耐用年数は、種類を選んだあとでも手で変えられる（360,000 × 0.250 × 8 ÷ 12 = 60,000、その80%は 48,000）
    await input(wrapper, '耐用年数').setValue('4')
    expect(formText(wrapper)).toContain('償却率0.250')
    expect(formText(wrapper)).toContain(compact('今期の償却費 60,000円'))
    expect(formText(wrapper)).toContain(compact('経費に入る額 48,000円'))
  })

  // 開いている年度が今年とは限らないので、年度の償却費は「今期」と書く（表の列・「この内容だと」・0円のときの文）
  it('資産の表と入力欄に「今年」の文字は無く、年度の償却費は「今期の償却費」と出る', async () => {
    const { wrapper } = await mountAssetsPage((work, equipment) => {
      addAsset(work, cameraValues({ equipment }))
    })
    await openAddForm(wrapper)
    await fillLaptop(wrapper)

    expect(textOf(mainOf(wrapper))).toContain(compact('今期の償却費 60,000円'))
    expect(textOf(mainOf(wrapper))).not.toContain('今年')

    // 償却費が0円になる期首（1円）でも、文は「今期」
    await input(wrapper, OPENING_LABEL).setValue('1')
    expect(formText(wrapper)).toContain(compact('今期の償却費が0円なので、仕訳は入りません。'))
    expect(textOf(mainOf(wrapper))).not.toContain('今年')
  })

  it('資産があるときは、「＋ 減価償却する資産を追加」か「修正」で入力欄を開くと、名前の欄にカーソルが入る', async () => {
    const { wrapper, store } = await mountAssetsPage((work, equipment) => {
      addAsset(work, cameraValues({ equipment }))
    })

    await openAddForm(wrapper)
    expect(document.activeElement).toBe(input(wrapper, '資産の名前').element)
    await pressInForm(wrapper, store, 'やめる')

    await openEditForm(wrapper, 'デジタルカメラ')
    expect(document.activeElement).toBe(input(wrapper, '資産の名前').element)
  })

  it('1つ目を「追加」すると、2つの表と追加のボタンに替わり、12月31日の決算整理の仕訳が帳簿に入る。入力欄は閉じる', async () => {
    const { wrapper, store } = await mountAssetsPage()
    await fillCamera(wrapper)

    await pressInForm(wrapper, store, '追加')

    expect(alertTexts(wrapper)).toEqual([])
    expect(isFormOpen(wrapper)).toBe(false)
    expect(hasClickable(mainOf(wrapper), ADD)).toBe(true)
    expect(mainOf(wrapper).get('h2').text()).toBe('減価償却の仕訳')
    expect(textOf(mainOf(wrapper))).toContain(compact(JOURNAL_NOTE))
    expect(assetRows(wrapper)).toEqual([CAMERA_ROW])
    expect(totalRow(wrapper)).toEqual(['合計', '', '', '360,000', '', '', '', '360,000', '48,000', '', '38,400', '312,000'])
    expect(journalRows(wrapper)).toEqual(CAMERA_JOURNAL)
    const year = openYearOf(store)
    expect(year.assets).toHaveLength(1)
    expect(year.assets[0]).toMatchObject({ name: 'デジタルカメラ', acquiredOn: '2026-05-20', cost: 360000, assetType: 'camera', usefulLife: 5, businessPercent: 80, depreciation: 48000 })
    expect(depreciationVouchersOf(year).map((voucher) => [voucher.date, voucher.closing])).toEqual([[`${YEAR}-12-31`, true]])
  })

  it('取得価額が10万円未満でも、止めず、知らせも出さずに入る', async () => {
    const { wrapper, store } = await mountAssetsPage()
    await fillCamera(wrapper)
    await input(wrapper, '取得価額').setValue('99999')

    expect(alertTexts(wrapper)).toEqual([])
    await pressInForm(wrapper, store, '追加')

    expect(alertTexts(wrapper)).toEqual([])
    expect(openYearOf(store).assets.map((asset) => asset.cost)).toEqual([99999])
  })

  it('「やめる」で、帳簿を変えずに入力欄を閉じる', async () => {
    const { wrapper, store } = await mountAssetsPage((work, equipment) => {
      addAsset(work, cameraValues({ equipment }))
    })
    const before = openYearOf(store)
    await openAddForm(wrapper)
    await fillLaptop(wrapper)

    await pressInForm(wrapper, store, 'やめる')

    expect(isFormOpen(wrapper)).toBe(false)
    expect(openYearOf(store)).toEqual(before)
    expect(assetRows(wrapper)).toEqual([CAMERA_ROW])
  })

  it('1つ目を追加したあと ⌘Z で取り消すと空の入力欄に戻り、⇧⌘Z でやり直すと表に戻って入力欄は残らない', async () => {
    const { wrapper, store } = await mountAssetsPage()
    await fillCamera(wrapper)
    await pressInForm(wrapper, store, '追加')
    expect(assetRows(wrapper)).toHaveLength(1)

    await press('z', { metaKey: true })
    await settle(store)

    expectOnlyEmptyForm(wrapper)
    expect(openYearOf(store).assets).toEqual([])
    expect(depreciationVouchersOf(openYearOf(store))).toEqual([])

    await press('z', { metaKey: true, shiftKey: true })
    await settle(store)

    expect(isFormOpen(wrapper)).toBe(false)
    expect(assetRows(wrapper)).toEqual([CAMERA_ROW])
    expect(journalRows(wrapper)).toEqual(CAMERA_JOURNAL)
  })

  it('選んだ勘定科目が、ほかの画面で表示しない設定になると、選んでいないことに戻る。ほかの欄の値は残る', async () => {
    const { wrapper, store, equipment } = await mountAssetsPage()
    await fillCamera(wrapper)
    await moveTo(wrapper, '出納帳')
    expect(store.changeAccounts({ type: 'setVisible', id: equipment, isVisible: false })).toEqual({ ok: true })
    await moveTo(wrapper, PAGE_NAME)

    expect(select(wrapper, '勘定科目').element.value).toBe('')
    expect(input(wrapper, '資産の名前').element.value).toBe('デジタルカメラ')
    await pressInForm(wrapper, store, '追加')
    expect(alertTexts(wrapper)).toEqual(['勘定科目を選んでください'])
    expect(openYearOf(store).assets).toEqual([])
  })

  it('打ちかけの値がある間は、⇧⌘Z でやり直さず、値を残す', async () => {
    const { wrapper, store } = await mountAssetsPage()
    await fillCamera(wrapper)
    await pressInForm(wrapper, store, '追加')
    await press('z', { metaKey: true })
    await settle(store)
    await input(wrapper, '資産の名前').setValue('別のカメラ')

    await press('z', { metaKey: true, shiftKey: true })
    await settle(store)

    expect(openYearOf(store).assets).toEqual([])
    expect(input(wrapper, '資産の名前').element.value).toBe('別のカメラ')
  })
})

describe('入力の途中でほかの画面へ移って戻ったとき', () => {
  const FIELDS = ['資産の名前', '取得日', '取得価額', '耐用年数', '事業割合']
  const values = (wrapper: VueWrapper): string[] => [...FIELDS.map((label) => input(wrapper, label).element.value), select(wrapper, '資産の種類').element.value]

  it('初めから出ている入力欄の値を残し、続きから追加できる', async () => {
    const { wrapper, store } = await mountAssetsPage()
    await fillCamera(wrapper)
    const before = values(wrapper)

    await moveTo(wrapper, '出納帳')
    await moveTo(wrapper, PAGE_NAME)

    expect(values(wrapper)).toEqual(before)
    expect(alertTexts(wrapper)).toEqual([])
    await pressInForm(wrapper, store, '追加')
    expect(assetRows(wrapper)).toEqual([CAMERA_ROW])
  })

  it('「修正」の値も残す。何も変えていなければ、入力欄を閉じる', async () => {
    const { wrapper, store } = await mountAssetsPage((work, equipment) => {
      addAsset(work, cameraValues({ equipment }))
    })
    await openEditForm(wrapper, 'デジタルカメラ')
    await moveTo(wrapper, '出納帳')
    await moveTo(wrapper, PAGE_NAME)
    expect(isFormOpen(wrapper)).toBe(false)

    await openEditForm(wrapper, 'デジタルカメラ')
    await input(wrapper, '資産の名前').setValue('一眼レフ')
    await moveTo(wrapper, '出納帳')
    await moveTo(wrapper, PAGE_NAME)
    expect(settingForm(wrapper).attributes('aria-label')).toBe('デジタルカメラを修正')
    await pressInForm(wrapper, store, '保存')
    expect(openYearOf(store).assets.map((asset) => asset.name)).toEqual(['一眼レフ'])
  })

  it('離れている間に、修正していた資産が変わったときは、値を残さない', async () => {
    let id = ''
    const { wrapper, store, equipment } = await mountAssetsPage((work, account) => {
      id = addAsset(work, cameraValues({ equipment: account })).id
    })
    await openEditForm(wrapper, 'デジタルカメラ')
    await input(wrapper, '資産の名前').setValue('一眼レフ')
    await moveTo(wrapper, '出納帳')
    updateAsset(store, id, cameraValues({ equipment }, { cost: 200000 }))
    await moveTo(wrapper, PAGE_NAME)

    expect(isFormOpen(wrapper)).toBe(false)
  })

  it('離れている間に確定すると入力欄を出さず、確定を取り消すと、打ちかけの値が戻る', async () => {
    const { wrapper, store } = await mountAssetsPage((work, equipment) => {
      addAsset(work, cameraValues({ equipment }))
    })
    await openAddForm(wrapper)
    await input(wrapper, '資産の名前').setValue('ノートパソコン')
    await moveTo(wrapper, '出納帳')
    expect(await store.closeYear()).toEqual({ ok: true })
    await moveTo(wrapper, PAGE_NAME)
    expect(isFormOpen(wrapper)).toBe(false)
    expect(isDisabled(clickableByName(mainOf(wrapper), ADD))).toBe(true)

    expect(await store.reopenYear()).toEqual({ ok: true })
    await settle(store)
    expect(input(wrapper, '資産の名前').element.value).toBe('ノートパソコン')
  })

  it('別の帳簿に切り替えたときは残さない', async () => {
    let other = ''
    const { wrapper, store } = await mountAssetsPage(async (work) => {
      other = await createFilledBook(work, { year: YEAR, officeName: '架空の別の事業所' })
    })
    await fillCamera(wrapper)
    await moveTo(wrapper, '出納帳')
    await openWith(store, other)
    await settle(store)
    await moveTo(wrapper, PAGE_NAME)

    expectOnlyEmptyForm(wrapper)
  })
})

describe('入れられない値', () => {
  it.each(['=カメラ', '+カメラ', '-カメラ', '＝カメラ', '＋カメラ', '－カメラ', '−カメラ'])('名前が「%s」のときは追加せず、理由を出す（先頭が式の記号）', async (name) => {
    const { wrapper, store } = await mountAssetsPage()
    await fillCamera(wrapper, name)

    await pressInForm(wrapper, store, '追加')

    expect(alertTexts(wrapper)).toHaveLength(1)
    expect(isFormOpen(wrapper)).toBe(true)
    expect(openYearOf(store).assets).toEqual([])
    expect(depreciationVouchersOf(openYearOf(store))).toEqual([])
  })

  it.each(['@カメラ', 'カメラ-2', 'A=B'])('名前が「%s」の資産は追加でき、仕訳の摘要がその名前になる', async (name) => {
    const { wrapper, store } = await mountAssetsPage()
    await fillCamera(wrapper, name)

    await pressInForm(wrapper, store, '追加')

    expect(alertTexts(wrapper)).toEqual([])
    expect(openYearOf(store).assets.map((asset) => asset.name)).toEqual([name])
    expect(journalRows(wrapper)[0][5]).toBe(compact(name))
  })

  it('取得日が2007年3月31日以前のときは追加せず、「2007年4月1日より前に取得した資産は、登録できません」と出す', async () => {
    const { wrapper, store } = await mountAssetsPage()
    await fillCamera(wrapper)
    await input(wrapper, '取得日').setValue('2007/3/31')

    await pressInForm(wrapper, store, '追加')

    expect(alertTexts(wrapper)).toEqual([compact(TOO_OLD_MESSAGE)])
    expect(openYearOf(store).assets).toEqual([])
  })

  it.each([
    ['0円', '0'],
    ['取得価額 + 1円', '240001'],
  ])('期首の帳簿価額が%sのときは追加せず、「期首の帳簿価額は、1円から取得価額までの数字で入れてください」と出す', async (_label, opening) => {
    const { wrapper, store } = await mountAssetsPage()
    await fillLaptop(wrapper)
    await input(wrapper, OPENING_LABEL).setValue(opening)

    await pressInForm(wrapper, store, '追加')

    expect(alertTexts(wrapper)).toEqual([compact(OPENING_RANGE_MESSAGE)])
    expect(input(wrapper, OPENING_LABEL).attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[role="alert"]').attributes('id')).toBeTruthy()
    expect(input(wrapper, OPENING_LABEL).attributes('aria-describedby')).toBe(wrapper.get('[role="alert"]').attributes('id'))
    expect(openYearOf(store).assets).toEqual([])
  })

  it('手で修正した期首の帳簿価額より取得価額を下げると、同じ理由を出して保存させない', async () => {
    const { wrapper, store } = await mountAssetsPage()
    await fillLaptop(wrapper)
    await input(wrapper, OPENING_LABEL).setValue('150000')
    await input(wrapper, '取得価額').setValue('120000')

    await pressInForm(wrapper, store, '追加')

    expect(alertTexts(wrapper)).toEqual([compact(OPENING_RANGE_MESSAGE)])
    expect(openYearOf(store).assets).toEqual([])
  })
})

describe('期首の帳簿価額の欄', () => {
  it('取得日が年度より前の資産にだけ出て、手で修正するまでは、取得日・取得価額・耐用年数に合わせて計算し直す', async () => {
    const { wrapper } = await mountAssetsPage()
    await fillCamera(wrapper)
    expect(hasField(wrapper, OPENING_LABEL)).toBe(false)

    // 2025/4/10 取得・240,000円・4年: 240,000 − 240,000 × 0.250 × 9 ÷ 12 = 195,000
    await fillLaptop(wrapper)
    expect(amountIn(wrapper, OPENING_LABEL)).toBe('195000')

    // 取得価額 200,000: 200,000 − 200,000 × 0.250 × 9 ÷ 12 = 162,500
    await input(wrapper, '取得価額').setValue('200000')
    expect(amountIn(wrapper, OPENING_LABEL)).toBe('162500')

    // 耐用年数 5年（0.200）: 200,000 − 200,000 × 0.200 × 9 ÷ 12 = 170,000
    await input(wrapper, '耐用年数').setValue('5')
    expect(amountIn(wrapper, OPENING_LABEL)).toBe('170000')

    // 取得日 2024/4/10: 2024年に 30,000、2025年に 40,000 を償却して 130,000
    await input(wrapper, '取得日').setValue('2024/4/10')
    expect(amountIn(wrapper, OPENING_LABEL)).toBe('130000')

    // 取得日を年度の中にすると、欄は消える
    await input(wrapper, '取得日').setValue('5/20')
    expect(hasField(wrapper, OPENING_LABEL)).toBe(false)
  })

  it('手で修正したあとは、取得価額・耐用年数・取得日を変えても、入れた値が残る。追加すると、その値から償却する', async () => {
    const { wrapper, store } = await mountAssetsPage()
    await fillLaptop(wrapper)

    await input(wrapper, OPENING_LABEL).setValue('150000')
    await input(wrapper, '取得価額').setValue('300000')
    await input(wrapper, '耐用年数').setValue('5')
    await input(wrapper, '取得日').setValue('2024/4/10')

    expect(amountIn(wrapper, OPENING_LABEL)).toBe('150000')
    // 今期の償却費は 300,000 × 0.200 = 60,000、経費に入る額は 54,000
    expect(formText(wrapper)).toContain(compact('今期の償却費 60,000円'))
    expect(formText(wrapper)).toContain(compact('経費に入る額 54,000円'))

    await pressInForm(wrapper, store, '追加')

    expect(openYearOf(store).assets[0]).toMatchObject({ acquiredOn: '2024-04-10', cost: 300000, usefulLife: 5, openingBookValue: 150000, depreciation: 60000, closingBookValue: 90000 })
    expect(assetRows(wrapper)[0].slice(7)).toEqual(['150,000', '60,000', '90%', '54,000', '90,000'])
  })

  it('保存済みの資産を「修正」で開いて取得価額・耐用年数を変えても、期首の帳簿価額は保存済みの値のまま', async () => {
    // 取得日から計算した期首は 195,000。150,000 に手で修正して保存してある
    const { wrapper, store } = await mountAssetsPage((work, equipment) => {
      addAsset(work, laptopValues({ equipment }, { openingBookValue: 150000 }))
    })

    await openEditForm(wrapper, 'ノートパソコン')
    expect(amountIn(wrapper, OPENING_LABEL)).toBe('150000')

    await input(wrapper, '取得価額').setValue('300000')
    await input(wrapper, '耐用年数').setValue('5')
    expect(amountIn(wrapper, OPENING_LABEL)).toBe('150000')

    await pressInForm(wrapper, store, '保存')

    expect(openYearOf(store).assets[0]).toMatchObject({ cost: 300000, usefulLife: 5, openingBookValue: 150000, depreciation: 60000, closingBookValue: 90000 })
  })

  // 人の回答（質問 cf0dba87）: 手で修正していない間だけ計算し直す。欄が出ていなかった資産は、まだ手で修正していないものとして扱う
  it('取得日が年度の中の保存済みの資産を「修正」で開き、取得日を年度より前に変えると、欄が出て計算した値が入る。保存すると、その値から償却する', async () => {
    const { wrapper, store } = await mountAssetsPage((work, equipment) => {
      addAsset(work, cameraValues({ equipment }))
    })

    await openEditForm(wrapper, 'デジタルカメラ')
    expect(hasField(wrapper, OPENING_LABEL)).toBe(false)

    // 2025/4/10 取得・360,000円・5年（0.200）: 360,000 − 360,000 × 0.200 × 9 ÷ 12 = 306,000
    await input(wrapper, '取得日').setValue('2025/4/10')
    expect(amountIn(wrapper, OPENING_LABEL)).toBe('306000')

    // 手で修正するまでは、取得価額を変えると計算し直す: 300,000 − 300,000 × 0.200 × 9 ÷ 12 = 255,000
    await input(wrapper, '取得価額').setValue('300000')
    expect(amountIn(wrapper, OPENING_LABEL)).toBe('255000')
    await input(wrapper, '取得価額').setValue('360000')

    await pressInForm(wrapper, store, '保存')

    // 今期の償却費は 360,000 × 0.200 = 72,000、期末は 306,000 − 72,000 = 234,000
    expect(openYearOf(store).assets[0]).toMatchObject({ acquiredOn: '2025-04-10', openingBookValue: 306000, depreciation: 72000, closingBookValue: 234000 })
  })

  it('取得日を年度より前に変えて出た欄を手で修正したあとは、取得価額・耐用年数・取得日を変えても、入れた値が残る', async () => {
    const { wrapper, store } = await mountAssetsPage((work, equipment) => {
      addAsset(work, cameraValues({ equipment }))
    })
    await openEditForm(wrapper, 'デジタルカメラ')
    await input(wrapper, '取得日').setValue('2025/4/10')

    await input(wrapper, OPENING_LABEL).setValue('250000')
    await input(wrapper, '取得価額').setValue('300000')
    await input(wrapper, '耐用年数').setValue('4')
    await input(wrapper, '取得日').setValue('2024/4/10')

    expect(amountIn(wrapper, OPENING_LABEL)).toBe('250000')

    await pressInForm(wrapper, store, '保存')

    expect(openYearOf(store).assets[0]).toMatchObject({ acquiredOn: '2024-04-10', cost: 300000, usefulLife: 4, openingBookValue: 250000 })
  })

  it('保存済みの資産を「修正」で開いて、何も変えずに「保存」しても、帳簿は変わらない', async () => {
    const { wrapper, store } = await mountAssetsPage((work, equipment) => {
      addAsset(work, laptopValues({ equipment }, { openingBookValue: 150000 }))
    })
    const before = openYearOf(store)

    await openEditForm(wrapper, 'ノートパソコン')
    await pressInForm(wrapper, store, '保存')

    expect(openYearOf(store)).toEqual(before)
    expect(store.canUndo.value).toBe(false)
  })
})

// 取得日の欄は、ほかの画面の日付の欄と同じ部品（src/components/DateInput.vue）で、同じ打ち方ができる（要件定義.md 4章「キーの動き」）。
// 年付きの形（2024/5/20）は、欄を離れても打ったまま残し、+・- では動かさない（訂正・削除の履歴の期間の欄と同じ）。
describe('取得日の欄の打ち方', () => {
  // 取得日の欄でキーを押す。押したキーの文字が欄に入らないように止められたか（preventDefault）を返す
  async function pressInAcquired(wrapper: VueWrapper, key: string): Promise<boolean> {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    input(wrapper, '取得日').element.dispatchEvent(event)
    await flushPromises()
    return event.defaultPrevented
  }

  const acquiredText = (wrapper: VueWrapper): string => input(wrapper, '取得日').element.value

  it('[SCN-ADJ-2-P1] 年の無い形（520）は、欄を離れると 5/20 の形にそろう', async () => {
    const { wrapper } = await mountAssetsPage()
    await fillCamera(wrapper)
    await input(wrapper, '取得日').setValue('520')

    await input(wrapper, '取得日').trigger('blur')

    expect(acquiredText(wrapper)).toBe('5/20')
    // 読んだ日付は同じ（5月から12月の8か月分）
    expect(formText(wrapper)).toContain(compact('今期の償却費 48,000円（5月から12月の8か月分）'))
  })

  it('[SCN-ADJ-2-N1] 年付きの形（2024/5/20）は、欄を離れても打ったまま残り、期首の帳簿価額の欄が出ている', async () => {
    const { wrapper } = await mountAssetsPage()
    await fillCamera(wrapper)
    await input(wrapper, '取得日').setValue('2024/5/20')

    await input(wrapper, '取得日').trigger('blur')

    expect(acquiredText(wrapper)).toBe('2024/5/20')
    expect(hasField(wrapper, OPENING_LABEL)).toBe(true)
  })

  it('[SCN-ADJ-2-P2] 年の無い形の日付で + を押すと1日後、- を押すと1日前になり、キーの文字は入らない', async () => {
    const { wrapper } = await mountAssetsPage()
    await fillCamera(wrapper)

    expect(await pressInAcquired(wrapper, '+')).toBe(true)
    expect(acquiredText(wrapper)).toBe('5/21')
    // 360,000 × 0.200 × 8 ÷ 12 = 48,000 のまま（同じ5月）
    expect(formText(wrapper)).toContain(compact('今期の償却費 48,000円'))

    expect(await pressInAcquired(wrapper, '-')).toBe(true)
    expect(await pressInAcquired(wrapper, '-')).toBe(true)
    expect(acquiredText(wrapper)).toBe('5/19')
  })

  it('[SCN-ADJ-2-N2] 年付きの形の日付で + を押しても、日付は変わらず、キーの文字も入らない', async () => {
    const { wrapper } = await mountAssetsPage()
    await fillLaptop(wrapper)

    expect(await pressInAcquired(wrapper, '+')).toBe(true)

    expect(acquiredText(wrapper)).toBe('2025/4/10')
    expect(amountIn(wrapper, OPENING_LABEL)).toBe('195000')
  })

  it('T は、今日（2027-01-10）が年度の外なので日付を入れず、キーの文字も入らない', async () => {
    const { wrapper } = await mountAssetsPage()
    await fillCamera(wrapper)

    expect(await pressInAcquired(wrapper, 't')).toBe(true)

    expect(acquiredText(wrapper)).toBe('5/20')
  })

  it('label と欄のつながりは残る', async () => {
    const { wrapper } = await mountAssetsPage()
    const field = input(wrapper, '取得日')

    expect(settingForm(wrapper).get(`label[for="${field.attributes('id')}"]`).text()).toBe('取得日')
  })
})

// Issue 旧#73 の2「出すとき」と、保存のボタンの5画面の決まり（要件定義.md 3章）。間違い（空でない欄を断る理由）は、打っている途中には何も出さず、
// 欄を離れたときは赤い枠だけにし、理由の文は「追加」「保存」を押したときに出す。足りない欄（空の欄）は、押すまで枠も文も出さない。
describe('断る理由を出すとき（旧#73 の2）', () => {
  // 欄に入って打つ（打っている途中）
  async function typeInto(field: DOMWrapper<HTMLInputElement>, value: string): Promise<void> {
    field.element.focus()
    await field.setValue(value)
  }

  // 欄を離れる（フォーカスがほかへ移る）
  async function leave(field: DOMWrapper<HTMLInputElement>): Promise<void> {
    field.element.blur()
    await flushPromises()
  }

  const alertClasses = (wrapper: VueWrapper): string[][] => wrapper.findAll('[role="alert"]').map((alert) => alert.classes())

  it.each([
    ['取得日', '2007/3/31', TOO_OLD_MESSAGE],
    ['取得価額', '0', '取得価額は1円以上の数字で入れてください'],
    ['耐用年数', '1', '耐用年数は2から50の数字で入れてください'],
    ['事業割合', '101', '事業割合は0から100の数字で入れてください'],
    ['資産の名前', '=カメラ', '名前の先頭に「=」は使えません'],
  ])('%s の間違いは、打っている間は何も出さず、欄を離れると赤い枠だけにし、「追加」を押すと理由を出して追加しない', async (label, value, message) => {
    const { wrapper, store } = await mountAssetsPage()
    await fillCamera(wrapper)
    const field = input(wrapper, label)

    await typeInto(field, value)
    expect(alertTexts(wrapper)).toEqual([])
    expect(field.classes()).not.toContain('has-error')
    expect(field.attributes('aria-invalid')).toBeUndefined()

    await leave(field)
    expect(alertTexts(wrapper)).toEqual([])
    expect(input(wrapper, label).classes()).toContain('has-error')
    expect(input(wrapper, label).attributes('aria-invalid')).toBe('true')
    expect(input(wrapper, label).attributes('aria-describedby')).toBeUndefined()

    await pressInForm(wrapper, store, '追加')

    expect(alertTexts(wrapper)).toEqual([compact(message)])
    expect(input(wrapper, label).classes()).toContain('has-error')
    // 欄は、理由の文とつながる（読み上げで、欄の理由が分かる）
    expect(input(wrapper, label).attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[role="alert"]').attributes('id')).toBeTruthy()
    expect(input(wrapper, label).attributes('aria-describedby')).toBe(wrapper.get('[role="alert"]').attributes('id'))
    // 赤い理由の文は、共通の形（13px・500）
    expect(alertClasses(wrapper)).toEqual([expect.arrayContaining(['error-text'])])
    expect(isFormOpen(wrapper)).toBe(true)
    expect(openYearOf(store).assets).toEqual([])
  })

  it('期首の帳簿価額の間違いは、打っている間は何も出さず、欄を離れると赤い枠と aria-invalid だけにする', async () => {
    const { wrapper } = await mountAssetsPage()
    await fillLaptop(wrapper)
    const field = input(wrapper, OPENING_LABEL)

    await typeInto(field, '0')
    expect(alertTexts(wrapper)).toEqual([])
    expect(field.classes()).not.toContain('has-error')
    expect(field.attributes('aria-invalid')).toBeUndefined()

    await leave(field)
    expect(alertTexts(wrapper)).toEqual([])
    expect(input(wrapper, OPENING_LABEL).classes()).toContain('has-error')
    expect(input(wrapper, OPENING_LABEL).attributes('aria-invalid')).toBe('true')
    expect(input(wrapper, OPENING_LABEL).attributes('aria-describedby')).toBeUndefined()

    // 1円（決まりに合う値）にして離れると、枠も属性も消える
    await typeInto(input(wrapper, OPENING_LABEL), '1')
    await leave(input(wrapper, OPENING_LABEL))
    expect(input(wrapper, OPENING_LABEL).classes()).not.toContain('has-error')
    expect(input(wrapper, OPENING_LABEL).attributes('aria-invalid')).toBeUndefined()
  })

  // 資産の勘定科目を全部、表示しない設定にすると、勘定科目の候補が無くなる（要件定義.md 5.8）
  it('勘定科目の候補が無いとき（足りない欄）は、欄を離れても何も出さず、「追加」を押すと理由を出し、欄を理由の文とつなぐ', async () => {
    const { wrapper, store } = await mountAssetsPage(hideAssetAccounts)
    const field = () => select(wrapper, '勘定科目')
    expect(field().findAll('option').map((option) => option.text())).toEqual(['選んでください'])
    await choose(wrapper, '資産の種類', 'カメラ')
    await input(wrapper, '資産の名前').setValue('デジタルカメラ')
    await input(wrapper, '取得日').setValue('5/20')
    await input(wrapper, '取得価額').setValue('360000')

    field().element.focus()
    field().element.blur()
    await flushPromises()
    expect(alertTexts(wrapper)).toEqual([])
    expect(field().classes()).not.toContain('has-error')
    expect(field().attributes('aria-invalid')).toBeUndefined()
    expect(field().attributes('aria-describedby')).toBeUndefined()

    await pressInForm(wrapper, store, '追加')

    expect(alertTexts(wrapper)).toEqual(['勘定科目を選んでください'])
    expect(field().classes()).toContain('has-error')
    expect(field().attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[role="alert"]').attributes('id')).toBeTruthy()
    expect(field().attributes('aria-describedby')).toBe(wrapper.get('[role="alert"]').attributes('id'))
    expect(openYearOf(store).assets).toEqual([])
  })

  it('空のまま「追加」を押すと、足りない欄に1つずつ理由を出す。耐用年数は、資産の種類を選ぶと入るので出さない', async () => {
    const { wrapper, store } = await mountAssetsPage()

    await pressInForm(wrapper, store, '追加')

    expect(alertTexts(wrapper)).toEqual(['名前を入れてください', '勘定科目を選んでください', `取得日は ${YEAR}/5/20 か 5/20 の形で入れてください`, '取得価額は1円以上の数字で入れてください', '資産の種類を選んでください'].map(compact))
    expect(openYearOf(store).assets).toEqual([])
  })

  it('同じ入力欄で、押して出た理由は、また打ち始めると消え、離れても赤い枠だけで、もう一度押すとまた出る。正しい値にして離れると枠も消える', async () => {
    const { wrapper, store } = await mountAssetsPage()
    await fillCamera(wrapper)
    const field = input(wrapper, '取得日')
    await typeInto(field, '2007/3/31')
    await leave(field)
    await pressInForm(wrapper, store, '追加')
    expect(alertTexts(wrapper)).toEqual([compact(TOO_OLD_MESSAGE)])

    await typeInto(field, '2007/3/3')
    expect(alertTexts(wrapper)).toEqual([])
    expect(input(wrapper, '取得日').classes()).not.toContain('has-error')

    await leave(field)
    expect(alertTexts(wrapper)).toEqual([])
    expect(input(wrapper, '取得日').classes()).toContain('has-error')

    await pressInForm(wrapper, store, '追加')
    expect(alertTexts(wrapper)).toEqual([compact(TOO_OLD_MESSAGE)])

    await typeInto(field, '5/20')
    await leave(field)
    expect(alertTexts(wrapper)).toEqual([])
    expect(input(wrapper, '取得日').classes()).not.toContain('has-error')
  })

  it('別のウインドウへ移っただけ（欄にフォーカスが残る blur）では、離れたことにせず、理由を出さない', async () => {
    const { wrapper } = await mountAssetsPage()
    await fillCamera(wrapper)
    const field = input(wrapper, '取得日')
    await typeInto(field, '2007/3/31')

    field.element.dispatchEvent(new FocusEvent('blur'))
    await flushPromises()

    expect(document.activeElement).toBe(field.element)
    expect(alertTexts(wrapper)).toEqual([])
  })

  it('空にした欄（足りない欄）は、欄を離れても出さず、「追加」を押したときに出す', async () => {
    const { wrapper, store } = await mountAssetsPage()
    await fillCamera(wrapper)
    const field = input(wrapper, '資産の名前')

    await typeInto(field, '')
    await leave(field)
    expect(alertTexts(wrapper)).toEqual([])

    await pressInForm(wrapper, store, '追加')

    expect(alertTexts(wrapper)).toEqual(['名前を入れてください'])
    expect(alertClasses(wrapper)).toEqual([expect.arrayContaining(['error-text'])])
    expect(openYearOf(store).assets).toEqual([])
  })

  it('空欄のまま「追加」を押して理由を出したあと、「やめる」で閉じて開き直すと、理由を出さない', async () => {
    const { wrapper, store } = await mountAssetsPage((work, equipment) => {
      addAsset(work, cameraValues({ equipment }))
    })
    await openAddForm(wrapper)
    await pressInForm(wrapper, store, '追加')
    expect(alertTexts(wrapper)).toContain('名前を入れてください')

    await pressInForm(wrapper, store, 'やめる')
    await openAddForm(wrapper)

    expect(alertTexts(wrapper)).toEqual([])
    expect(input(wrapper, '資産の名前').classes()).not.toContain('has-error')
  })

  it('間違いを打って離れずに「追加」を押したときも、今のまま理由を出して追加しない', async () => {
    const { wrapper, store } = await mountAssetsPage()
    await fillCamera(wrapper)
    await typeInto(input(wrapper, '取得価額'), '0')

    await pressInForm(wrapper, store, '追加')

    expect(alertTexts(wrapper)).toEqual([compact('取得価額は1円以上の数字で入れてください')])
    expect(openYearOf(store).assets).toEqual([])
  })
})

// 金額の欄（取得価額・期首の帳簿価額）は、押して入ったときに全部選び、もう一度押すと、押した位置にカーソルを置く（要件定義.md 4章）。
describe('金額の欄を押したとき', () => {
  const selection = (field: HTMLInputElement): (number | null)[] => [field.selectionStart, field.selectionEnd]

  // 欄に入っていない状態から、欄を押して入る（押し始め → 欄に入る → 押し終わり）
  async function pressToEnter(field: DOMWrapper<HTMLInputElement>): Promise<void> {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
    await field.trigger('mousedown')
    field.element.focus()
    await field.trigger('click')
  }

  // 入っている欄の、from 文字目を押す（カーソルは、ブラウザが押した位置に置く）
  async function pressInside(field: DOMWrapper<HTMLInputElement>, from: number): Promise<void> {
    await field.trigger('mousedown')
    field.element.setSelectionRange(from, from)
    await field.trigger('click')
  }

  it('値の入った取得価額の欄を押して入ると、全部選ぶ。もう一度押すと、押した位置にカーソルを置く', async () => {
    const { wrapper } = await mountAssetsPage((work, equipment) => {
      addAsset(work, cameraValues({ equipment }))
    })
    await openEditForm(wrapper, 'デジタルカメラ')
    const field = input(wrapper, '取得価額')
    const { length } = field.element.value
    expect(length).toBeGreaterThan(0)

    await pressToEnter(field)
    expect(selection(field.element)).toEqual([0, length])

    await pressInside(field, 2)
    expect(selection(field.element)).toEqual([2, 2])
  })

  it('期首の帳簿価額の欄も、押して入ると全部選ぶ。押しただけでは手で修正した扱いにならず、取得価額に追従する', async () => {
    const { wrapper } = await mountAssetsPage()
    await fillLaptop(wrapper)
    const field = input(wrapper, OPENING_LABEL)
    expect(amountIn(wrapper, OPENING_LABEL)).toBe('195000')

    await pressToEnter(field)
    expect(selection(field.element)).toEqual([0, field.element.value.length])
    await pressInside(field, 1)
    expect(selection(field.element)).toEqual([1, 1])

    // 200,000 − 200,000 × 0.250 × 9 ÷ 12 = 162,500
    await input(wrapper, '取得価額').setValue('200000')
    expect(amountIn(wrapper, OPENING_LABEL)).toBe('162500')
  })

  it('期首の帳簿価額の欄に1文字でも打つと、取得価額を変えても、打った値が残る', async () => {
    const { wrapper } = await mountAssetsPage()
    await fillLaptop(wrapper)
    const field = input(wrapper, OPENING_LABEL)
    await pressToEnter(field)

    await field.setValue('1950001')
    await input(wrapper, '取得価額').setValue('200000')

    expect(amountIn(wrapper, OPENING_LABEL)).toBe('1950001')
  })
})

// 「この内容だと」は、中身が空のときも入っているときも、高さを取るための見えない文（aria-hidden）を同じ中身で置く。
// 高さが見えない文で決まるので、文が折り返す狭い幅でも、取得価額を入れたり消したりしたときに、下のボタンが動かない（order の「ボタンの位置が動かないようにする」）。
// テストの環境は配置を計算しないので、ここでは、高さを決める要素が2つの状態で同じことを見る。
describe('「この内容だと」の高さを取る見えない文', () => {
  const NOTES = ['今期の償却費が0円なので、仕訳は入りません。', '追加すると、12月31日の仕訳として帳簿に入ります。', '保存すると、12月31日の仕訳にも反映されます。']
  const MAX_AMOUNT_TEXT = '99,999,999,999'

  // 入力欄の、見えない文（読み上げない要素）の文字。上から順
  function hiddenTexts(wrapper: VueWrapper): string[] {
    return settingForm(wrapper)
      .findAll('[aria-hidden="true"]')
      .map((item) => textOf(item))
  }

  // 入力欄のボタンの名前。左から順
  function buttonNames(wrapper: VueWrapper): string[] {
    return settingForm(wrapper)
      .findAll('button')
      .map((button) => textOf(button))
  }

  // 見えない文と同じ入れ物に重なっている、見える文（その文字で始まるもの）
  function shownTextStarting(wrapper: VueWrapper, start: string): string {
    const found = settingForm(wrapper)
      .findAll('*')
      .filter((item) => item.attributes('aria-hidden') === undefined && item.element.parentElement?.querySelector(':scope > [aria-hidden="true"]') != null && textOf(item).startsWith(compact(start)))
    if (found.length !== 1) throw new Error(`「${start}」で始まる見える文が${found.length}個ある（1個のはず）`)
    return textOf(found[0])
  }

  function expectSizers(texts: readonly string[]): void {
    // 今期の償却費の行: 上限の金額と、月数の文の12とおり
    const months = ['（12月の1か月分）', ...Array.from({ length: 11 }, (_, index) => `（${11 - index}月から12月の${index + 2}か月分）`)]
    expect(texts.slice(0, 12)).toEqual(months.map((text) => compact(`今期の償却費 ${MAX_AMOUNT_TEXT}円${text}`)))
    // 経費に入る額の行
    expect(texts[12]).toBe(compact(`経費に入る額 ${MAX_AMOUNT_TEXT}円`))
    // 説明文の行: 出うる3つの文
    expect(texts.slice(13)).toEqual(NOTES.map(compact))
  }

  it('追加の入力欄: 取得価額が空のときと入っているときで、見えない文とボタンの並びが同じ', async () => {
    const { wrapper } = await mountAssetsPage()
    await fillCamera(wrapper)
    await input(wrapper, '取得価額').setValue('')
    const emptyTexts = hiddenTexts(wrapper)
    const emptyButtons = buttonNames(wrapper)
    // 空のときは、金額の文を出していない
    expect(formText(wrapper)).not.toContain(compact('48,000円'))

    await input(wrapper, '取得価額').setValue('360000')

    expect(formText(wrapper)).toContain(compact('今期の償却費 48,000円（5月から12月の8か月分）'))
    expect(hiddenTexts(wrapper)).toEqual(emptyTexts)
    expect(buttonNames(wrapper)).toEqual(emptyButtons)
    expect(emptyButtons).toEqual(['追加'])
    expectSizers(emptyTexts)
  })

  it('修正の入力欄: 取得価額が入っているときと空のときで、見えない文とボタンの並びが同じ', async () => {
    const { wrapper } = await mountAssetsPage((work, equipment) => {
      addAsset(work, cameraValues({ equipment }))
    })
    await openEditForm(wrapper, 'デジタルカメラ')
    const filledTexts = hiddenTexts(wrapper)
    const filledButtons = buttonNames(wrapper)
    expect(shownTextStarting(wrapper, '保存すると')).toBe(compact(NOTES[2]))

    await input(wrapper, '取得価額').setValue('')

    expect(formText(wrapper)).not.toContain(compact('48,000円'))
    expect(hiddenTexts(wrapper)).toEqual(filledTexts)
    expect(buttonNames(wrapper)).toEqual(filledButtons)
    expect(filledButtons).toEqual(['この資産を削除', 'やめる', '保存'])
    expectSizers(filledTexts)
  })

  it('見える文は、見えない文より長くならない（取得価額が上限で、1月に取得した資産）', async () => {
    const { wrapper } = await mountAssetsPage()
    await fillCamera(wrapper)
    // 99,999,999,999 × 0.200 = 19,999,999,999.8 → 20,000,000,000。事業割合100%
    await input(wrapper, '取得日').setValue('1/10')
    await input(wrapper, '取得価額').setValue('99999999999')
    await input(wrapper, '事業割合').setValue('100')
    const hidden = hiddenTexts(wrapper)

    const depreciation = shownTextStarting(wrapper, '今期の償却費')
    const expense = shownTextStarting(wrapper, '経費に入る額')

    expect(depreciation).toBe(compact('今期の償却費 20,000,000,000円（1月から12月の12か月分）'))
    // 同じ月数の文の見えない文と、同じ長さ（金額の桁数が同じ）
    expect(hidden).toContain(compact(`今期の償却費 ${MAX_AMOUNT_TEXT}円（1月から12月の12か月分）`))
    expect(depreciation.length).toBeLessThanOrEqual(compact(`今期の償却費 ${MAX_AMOUNT_TEXT}円（1月から12月の12か月分）`).length)
    expect(expense.length).toBeLessThanOrEqual(hidden[12].length)
  })

  it('償却費が0円の資産の説明文も、重ねてある3つの文の1つ', async () => {
    const { wrapper } = await mountAssetsPage()
    await fillLaptop(wrapper)

    await input(wrapper, OPENING_LABEL).setValue('1')

    expect(shownTextStarting(wrapper, '今期の償却費が0円')).toBe(compact(NOTES[0]))
    expect(hiddenTexts(wrapper).slice(13)).toContain(compact(NOTES[0]))
  })
})

describe('資産を修正・削除する', () => {
  async function mountWithCamera() {
    return mountAssetsPage((work, equipment) => {
      addAsset(work, cameraValues({ equipment }))
    })
  }

  it('名前の横の「修正」で、今の内容が入った入力欄が開く。事業割合を変えて「保存」すると、表と仕訳にも反映される', async () => {
    const { wrapper, store } = await mountWithCamera()
    const [voucher] = depreciationVouchersOf(openYearOf(store))

    await openEditForm(wrapper, 'デジタルカメラ')

    expect(settingForm(wrapper).attributes('aria-label')).toBe('デジタルカメラを修正')
    expect(input(wrapper, '資産の名前').element.value).toBe('デジタルカメラ')
    expect(input(wrapper, '取得価額').element.value.replace(/,/g, '')).toBe('360000')
    expect(input(wrapper, '耐用年数').element.value).toBe('5')
    expect(input(wrapper, '事業割合').element.value).toBe('80')
    expect(formText(wrapper)).toContain(compact('今期の償却費 48,000円'))
    expect(formText(wrapper)).toContain(compact('経費に入る額 38,400円'))
    expect(hasClickable(settingForm(wrapper), 'この資産を削除')).toBe(true)

    await input(wrapper, '事業割合').setValue('50')
    expect(formText(wrapper)).toContain(compact('経費に入る額 24,000円'))
    await pressInForm(wrapper, store, '保存')

    expect(isFormOpen(wrapper)).toBe(false)
    expect(assetRows(wrapper)).toEqual([[...CAMERA_ROW.slice(0, 9), '50%', '24,000', '312,000']])
    expect(journalRows(wrapper)).toEqual([
      ['12/31決算整理', '減価償却費', '24,000', '工具器具備品', '48,000', 'デジタルカメラ'],
      ['', '事業主貸', '24,000', '', '', ''],
    ])
    // 同じ伝票（ID・番号）が変わる
    expect(depreciationVouchersOf(openYearOf(store)).map((item) => [item.id, item.no])).toEqual([[voucher.id, voucher.no]])
  })

  it('「この資産を削除」で、履歴に残る削除の確認の窓が出る。「やめる」では消えず、「削除」で資産と仕訳が消えて空の入力欄に戻り、⌘Z で表に戻る', async () => {
    const { wrapper, store } = await mountWithCamera()
    const before = openYearOf(store)
    await openEditForm(wrapper, 'デジタルカメラ')

    await click(clickableByName(settingForm(wrapper), 'この資産を削除'))

    const dialog = requireDeleteDialog()
    expect(dialog.getAttribute('role')).toBe('alertdialog')
    expect(compact(dialog.textContent ?? '')).toContain(compact(DELETE_DESCRIPTION))
    expect(dialogButtonNames(dialog)).toEqual(['やめる', '削除'])

    await cancelDelete()
    await settle(store)
    expect(openNoticeDialog()).toBeNull()
    expect(openYearOf(store)).toEqual(before)

    await click(clickableByName(settingForm(wrapper), 'この資産を削除'))
    await confirmDelete()
    await settle(store)

    expectOnlyEmptyForm(wrapper)
    expect(openYearOf(store).assets).toEqual([])
    expect(depreciationVouchersOf(openYearOf(store))).toEqual([])

    await press('z', { metaKey: true })
    await settle(store)

    expect(isFormOpen(wrapper)).toBe(false)
    expect(assetRows(wrapper)).toEqual([CAMERA_ROW])
    expect(journalRows(wrapper)).toEqual(CAMERA_JOURNAL)
  })

  it('最後の資産を削除したあとの入力欄に打ちかけの値があるとき、⌘Z の1回目は値を初めに戻すだけで、2回目で削除を取り消す', async () => {
    const { wrapper, store } = await mountWithCamera()
    await openEditForm(wrapper, 'デジタルカメラ')
    await click(clickableByName(settingForm(wrapper), 'この資産を削除'))
    await confirmDelete()
    await settle(store)
    await fillLaptop(wrapper)

    await press('z', { metaKey: true })
    await settle(store)
    expectOnlyEmptyForm(wrapper)
    expect(openYearOf(store).assets).toEqual([])

    await press('z', { metaKey: true })
    await settle(store)
    expect(isFormOpen(wrapper)).toBe(false)
    expect(assetRows(wrapper)).toEqual([CAMERA_ROW])
  })

  it('確定済みの年度では、「＋ 減価償却する資産を追加」と「修正」を押せない。資産と仕訳は見える', async () => {
    const { wrapper, store } = await mountAssetsPage(async (work, equipment) => {
      addAsset(work, cameraValues({ equipment }))
      expect(await work.closeYear()).toEqual({ ok: true })
    })
    const before = openYearOf(store)
    const main = mainOf(wrapper)

    expect(assetRows(wrapper)).toEqual([CAMERA_ROW])
    expect(journalRows(wrapper)).toEqual(CAMERA_JOURNAL)
    expect(isDisabled(clickableByName(main, ADD))).toBe(true)
    expect(isDisabled(clickableByName(main, 'デジタルカメラを修正'))).toBe(true)

    await click(clickableByName(main, ADD))
    await click(clickableByName(main, 'デジタルカメラを修正'))
    await press('z', { metaKey: true })
    await settle(store)

    expect(isFormOpen(wrapper)).toBe(false)
    expect(openYearOf(store)).toEqual(before)
  })
})

describe('前の年の期末と、この年度の期首がずれたときの知らせ', () => {
  // 2026年の帳簿にノートパソコン（期末 135,000）とカメラ（期末 312,000）を入れて翌年を作り、
  // そのあと、前の年の資産（edited に渡した名前のもの）の取得価額を下げる。翌年（2027年）の年度のフォルダの場所を返す。
  //   ノートパソコン: 取得価額 200,000 → 今期の償却費 50,000、期末 195,000 − 50,000 = 145,000
  //   カメラ: 取得価額 300,000 → 今期の償却費 40,000、期末 260,000
  function twoYears(edited: readonly ('ノートパソコン' | 'デジタルカメラ')[]): Prepare {
    return async (work, equipment) => {
      const folder = work.folder.value
      if (folder === null) throw new Error('帳簿を開いていない')
      const laptop = addAsset(work, laptopValues({ equipment }))
      const camera = addAsset(work, cameraValues({ equipment }))
      await work.flushSaves()
      const next = await work.createNextYear()
      if (!next.ok) throw new Error(`翌年を作れなかった: ${JSON.stringify(next)}`)
      await openWith(work, folder)
      if (edited.includes('ノートパソコン')) updateAsset(work, laptop.id, laptopValues({ equipment }, { cost: 200000 }))
      if (edited.includes('デジタルカメラ')) updateAsset(work, camera.id, cameraValues({ equipment }, { cost: 300000, openingBookValue: 300000 }))
      await work.flushSaves()
      return next.folder
    }
  }

  const LAPTOP_NOTICE = '「ノートパソコン」の期首の帳簿価額が、前の年の期末（145,000）と違います。'
  const CAMERA_NOTICE = '「デジタルカメラ」の期首の帳簿価額が、前の年の期末（260,000）と違います。'

  // 文字が、ちょうどその文の要素（いちばん内側のもの）
  function noticeElements(wrapper: VueWrapper, text: string): DOMWrapper<Element>[] {
    return mainOf(wrapper)
      .findAll('*')
      .filter((item) => item.element.children.length === 0 && compact(item.text()) === compact(text))
  }

  // 「〜と違います。」で終わる知らせの行の文字（上から順）
  function noticeTexts(wrapper: VueWrapper): string[] {
    return mainOf(wrapper)
      .findAll('*')
      .filter((item) => item.element.children.length === 0 && /^「.+」の期首の帳簿価額が、前の年の期末（[\d,]+）と違います。$/.test(compact(item.text())))
      .map((item) => compact(item.text()))
  }

  it('前の年と合っているときは、知らせを出さない', async () => {
    const { wrapper } = await mountAssetsPage(twoYears([]))

    expect(assetRows(wrapper).map((cells) => [cells[0], cells[7]])).toEqual([
      ['ノートパソコン', '135,000'],
      ['デジタルカメラ', '312,000'],
    ])
    expect(noticeTexts(wrapper)).toEqual([])
  })

  it('ずれた資産の知らせを、資産の表の下に、赤くしない普通の文字で1行出す。翌年の資産は変えない', async () => {
    const { wrapper, store } = await mountAssetsPage(twoYears(['ノートパソコン']))

    expect(noticeTexts(wrapper)).toEqual([compact(LAPTOP_NOTICE)])
    // 表（合計の行）のあと、追加のボタンの前
    expect(firstMissingInOrder(textOf(mainOf(wrapper)), ['合計', LAPTOP_NOTICE, ADD, '減価償却の仕訳'])).toBeNull()
    // 赤い文（role="alert"）や、画面の上の赤い知らせ（role="status"）にしない
    const [notice] = noticeElements(wrapper, LAPTOP_NOTICE)
    expect(notice.element.closest('[role="alert"], [role="status"]')).toBeNull()
    expect(alertTexts(wrapper)).toEqual([])
    // 翌年の期首は、作ったときの 135,000 のまま
    expect(openYearOf(store).assets.map((asset) => asset.openingBookValue)).toEqual([135000, 312000])
    expect(store.canUndo.value).toBe(false)
  })

  it('ずれた資産が2つなら、資産ごとに1行ずつ、表の並びの順に出す', async () => {
    const { wrapper } = await mountAssetsPage(twoYears(['ノートパソコン', 'デジタルカメラ']))

    expect(noticeTexts(wrapper)).toEqual([compact(LAPTOP_NOTICE), compact(CAMERA_NOTICE)])
  })

  it('「修正」で期首の帳簿価額を前の年の期末に修正して保存すると、その資産の知らせが消える', async () => {
    const { wrapper, store } = await mountAssetsPage(twoYears(['ノートパソコン', 'デジタルカメラ']))
    expect(noticeTexts(wrapper)).toHaveLength(2)

    await openEditForm(wrapper, 'ノートパソコン')
    expect(amountIn(wrapper, OPENING_LABEL)).toBe('135000')
    await input(wrapper, OPENING_LABEL).setValue('145000')
    await pressInForm(wrapper, store, '保存')

    expect(noticeTexts(wrapper)).toEqual([compact(CAMERA_NOTICE)])
    const laptop = openYearOf(store).assets[0]
    expect(assetOf(openYearOf(store), laptop.id)).toMatchObject({ name: 'ノートパソコン', openingBookValue: 145000, depreciation: 60000, closingBookValue: 85000 })
  })

  it('確定済みの年度では、ずれていても知らせを出さない', async () => {
    const prepareTwoYears = twoYears(['ノートパソコン'])
    const { wrapper } = await mountAssetsPage(async (work, equipment) => {
      const nextFolder = await prepareTwoYears(work, equipment)
      if (typeof nextFolder !== 'string') throw new Error('翌年の年度のフォルダが無い')
      await openWith(work, nextFolder)
      expect(await work.closeYear()).toEqual({ ok: true })
      return nextFolder
    })

    expect(assetRows(wrapper).map((cells) => cells[0])).toEqual(['ノートパソコン', 'デジタルカメラ'])
    expect(noticeTexts(wrapper)).toEqual([])
  })
})
