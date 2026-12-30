// @vitest-environment happy-dom
import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { MockInstance } from 'vitest'
import type { Filing, Procedure } from '@core/model'
import { press, settle } from './cashbookInput'
import { click, clickableByName, compact, editYearFile, firstMissingInOrder, hasClickable, mountApp, storageWithLedgers, textOf } from './mountApp'
import {
  BACK_TO_LATEST,
  DEADLINE_LABEL,
  DOCUMENT_TITLE,
  FIX,
  FROM_LABEL,
  LATE_NOTICE,
  LOCATION_LABEL,
  NEXT,
  OPERATOR_LABEL,
  OTHER_LABEL,
  PAGE_NAME,
  SAVED_MARK,
  documentPreview,
  fieldByLabel,
  freeDeadlineField,
  hasPastSection,
  isFormShown,
  pastNames,
  pastSection,
  procedureForm,
  readOfficeFile,
  savedContent,
  selectedPastName,
  startEditing,
  writeProcedures,
} from './procedures'
import {
  PRINT,
  SAVE_PDF,
  checkboxStates,
  chooseOption,
  optionTexts,
  paperText,
  previewPageRows,
  printHeader,
  printHeading,
  printPaper,
  printReceiver,
  printedPageRows,
  savePdf,
  selectByLabel,
  selectNames,
  selectedText,
  toggleCheckbox,
  withPrintReceiver,
} from './printPage'
import { yearFolderOf } from './support'

enableAutoUnmount(afterEach)

// 事務手続の書類の画面（要件定義.md 5.11、保存形式.md 3.6、docs/design/Jimu.dc.html）。
// 今日は 2027年5月10日。帳簿は 2027年の青色申告。
const NOW = () => new Date('2027-05-10T09:30:00+09:00')
const YEAR = 2027
const OFFICE_A = '架空の事業所'
const OFFICE_B = '架空の第二事業所'
const FOLDER_A = yearFolderOf(OFFICE_A, YEAR)
const FOLDER_B = yearFolderOf(OFFICE_B, YEAR)

const SAVED: Procedure = { from: '2027-01-01', operator: '架空 太郎', deadline: '取引の翌月末まで', location: '事務所のパソコン', other: '' }

type BookSpec = { name: string; filing?: Filing; year?: number; procedures?: Procedure[] }

// 帳簿を作って（書類を入れ）、1つ目を開いたところまで進める。
async function mountOpened(books: BookSpec[], now: () => Date = NOW) {
  const storage = await storageWithLedgers(books.map((book) => ({ name: book.name, filing: book.filing ?? 'blue', year: book.year ?? YEAR })))
  for (const book of books) {
    const folder = yearFolderOf(book.name, book.year ?? YEAR)
    if (book.procedures !== undefined) await writeProcedures(storage, folder, book.procedures)
  }
  const mounted = await mountApp(storage, now)
  await mounted.session.openBook(yearFolderOf(books[0].name, books[0].year ?? YEAR))
  await flushPromises()
  return { storage, ...mounted }
}

// メニューから、この画面を開く。
async function openPage(wrapper: VueWrapper): Promise<void> {
  await click(clickableByName(wrapper.get('nav'), PAGE_NAME))
}

async function mountPage(books: BookSpec[], now: () => Date = NOW) {
  const mounted = await mountOpened(books, now)
  await openPage(mounted.wrapper)
  return mounted
}

function menuNames(wrapper: VueWrapper): string[] {
  return wrapper
    .get('nav')
    .findAll('button, a')
    .map((item) => textOf(item))
}

function saveButton(wrapper: VueWrapper) {
  return clickableByName(wrapper.get('main'), '保存')
}

function isSaveEnabled(wrapper: VueWrapper): boolean {
  return saveButton(wrapper).attributes('disabled') === undefined
}

function previewText(wrapper: VueWrapper): string {
  return textOf(documentPreview(wrapper))
}

function valueOf(wrapper: VueWrapper, label: string): string {
  return fieldByLabel(wrapper, label).element.value
}

describe('メニューと、白色申告の年度', () => {
  it('青色申告の年度では、設定のいちばん下に「事務手続の書類」が出て、押すとこの画面が出る', async () => {
    const { wrapper } = await mountOpened([{ name: OFFICE_A }])

    // 設定のあとは、見出しの無い「使い方」だけ（要件定義.md 3章）
    const names = menuNames(wrapper)
    expect(names.at(-1)).toBe('使い方')
    expect(names.at(-2)).toBe(PAGE_NAME)
    expect(names.indexOf(compact('データの取り込み'))).toBe(names.length - 3)

    await openPage(wrapper)
    expect(textOf(wrapper.get('main').get('h1'))).toBe(PAGE_NAME)
  })

  it('白色申告の年度では、メニューに出ない', async () => {
    const { wrapper } = await mountOpened([{ name: OFFICE_A, filing: 'white' }])

    expect(menuNames(wrapper)).not.toContain(PAGE_NAME)
    expect(menuNames(wrapper).slice(-2)).toEqual([compact('データの取り込み'), '使い方'])
  })
})

describe('見出しの行', () => {
  it('「PDF保存」と「印刷」は、書類を保存するまで押せない。保存すると押せる', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A }])

    const isEnabled = (name: string): boolean => clickableByName(wrapper.get('main'), name).attributes('disabled') === undefined
    for (const name of [SAVE_PDF, PRINT]) {
      expect(clickableByName(wrapper.get('main'), name).element.tagName).toBe('BUTTON')
      expect(isEnabled(name)).toBe(false)
    }

    // 担当者・入力の期限・保存場所がそろっていても、保存するまでは押せない
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('事務所のパソコン')
    await flushPromises()
    expect(isEnabled(SAVE_PDF)).toBe(false)
    expect(isEnabled(PRINT)).toBe(false)

    await click(saveButton(wrapper))
    await flushPromises()

    expect(isEnabled(SAVE_PDF)).toBe(true)
    expect(isEnabled(PRINT)).toBe(true)
  })

  it('説明と、使い方へのリンクを出し、控除の表は出さない', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A }])

    const text = textOf(wrapper.get('main'))
    expect(text).toContain(compact('青色申告特別控除の最高額（75万円）に必要な優良な電子帳簿のための書類です。'))
    expect(text).toContain(compact('控除の種類と条件は、使い方の青色申告特別控除を受けるためにはにあります。'))
    expect(wrapper.get('main').findAll('table')).toHaveLength(0)
  })

  it('リンクを押すと使い方の「青色申告特別控除を受けるためには」が開き、戻ると打ちかけの入力が残る。メニューから開いた使い方は最初の項目から出す', async () => {
    const { wrapper, session } = await mountPage([{ name: OFFICE_A }])
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')

    await click(clickableByName(wrapper.get('main'), '青色申告特別控除を受けるためには'))
    expect(wrapper.get('main h1').text()).toBe('使い方')
    expect(wrapper.get('main article h2').text()).toBe('青色申告特別控除を受けるためには')

    session.goBack()
    await flushPromises()
    expect(fieldByLabel(wrapper, OPERATOR_LABEL).element.value).toBe('架空 太郎')

    session.navigate('usage')
    await flushPromises()
    expect(wrapper.get('main article h2').text()).toBe('帳簿を作る・開く')
  })
})

describe('入力欄と初めの値', () => {
  it('まだ保存していなければ、適用する日は年度の1月1日、期限は「取引の日から2か月以内」、担当者・保存場所・その他は空。保存場所は例を薄い文字で出す', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A }])

    expect(valueOf(wrapper, FROM_LABEL)).toBe('2027-01-01')
    expect(fieldByLabel(wrapper, FROM_LABEL).attributes('type')).toBe('date')
    // 適用する日の欄は、いちばん上
    expect(wrapper.get('main').get('form').findAll('label').map((item) => textOf(item))[0]).toBe(FROM_LABEL)
    expect(valueOf(wrapper, OPERATOR_LABEL)).toBe('')
    expect(valueOf(wrapper, DEADLINE_LABEL)).toBe('取引の日から2か月以内')
    expect(valueOf(wrapper, LOCATION_LABEL)).toBe('')
    expect(fieldByLabel(wrapper, LOCATION_LABEL).attributes('placeholder')).toBe('例: 事務所のパソコン')
    expect(valueOf(wrapper, OTHER_LABEL)).toBe('')
    expect(freeDeadlineField(wrapper)).toBeNull()
  })

  it('入力の期限の選択肢は2つと「その他（自由記入）」', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A }])

    const options = fieldByLabel(wrapper, DEADLINE_LABEL)
      .findAll('option')
      .map((item) => textOf(item))
    expect(options).toEqual(['取引の翌月末まで', '取引の日から2か月以内', 'その他（自由記入）'].map(compact))
  })

  it('画面を開いて初めの値が出ていても、保存を押すまで office.json に書かない', async () => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A }])
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    await settle(store)

    expect((await readOfficeFile(storage, FOLDER_A)).procedures).toEqual([])
    expect(store.canUndo.value).toBe(false)
  })

  it('「その他（自由記入）」を選んだときだけ、書く欄が出て、書いた文が書類に入る', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A }])

    await fieldByLabel(wrapper, DEADLINE_LABEL).setValue('その他（自由記入）')
    const free = freeDeadlineField(wrapper)
    if (free === null) throw new Error('「その他（自由記入）」を選んでも書く欄が出ない')
    await free.setValue('取引の日から1週間以内')

    expect(previewText(wrapper)).toContain(compact('入力担当者は、取引の日から1週間以内に仕訳を入力する。'))

    await fieldByLabel(wrapper, DEADLINE_LABEL).setValue('取引の翌月末まで')
    expect(freeDeadlineField(wrapper)).toBeNull()
    expect(previewText(wrapper)).toContain(compact('入力担当者は、取引の翌月末までに仕訳を入力する。'))
  })

  it('保存してある期限が選択肢に無い文なら、「その他（自由記入）」を選んだ形で、その文を出す', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: [{ ...SAVED, deadline: '取引の日から1週間以内' }] }])
    await startEditing(wrapper, FIX)

    expect(valueOf(wrapper, DEADLINE_LABEL)).toBe('その他（自由記入）')
    expect(freeDeadlineField(wrapper)?.element.value).toBe('取引の日から1週間以内')
  })

  it('保存してある書類があれば、入力欄を出さず、その内容を文字だけで出す', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: [{ ...SAVED, deadline: '取引の翌月20日まで', location: '架空の外付けディスク', other: '架空の決まり' }] }])

    expect(isFormShown(wrapper)).toBe(false)
    expect(
      firstMissingInOrder(savedContent(wrapper), [
        SAVED_MARK,
        FROM_LABEL,
        '2027年1月1日',
        OPERATOR_LABEL,
        '架空 太郎',
        DEADLINE_LABEL,
        '取引の翌月20日まで',
        LOCATION_LABEL,
        '架空の外付けディスク',
        'その他',
        '架空の決まり',
        NEXT,
        FIX,
      ]),
    ).toBeNull()
  })

  it('その他が空なら、文字だけの内容にその他の行を出さない', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])

    expect(savedContent(wrapper)).not.toContain('その他')
  })
})

describe('書類の見本', () => {
  it('打つとその場で変わり、題・事業所の名前・適用する日の1行・項目1〜5が見本の文で出る', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A }])

    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('事務所のパソコン')

    expect(
      firstMissingInOrder(previewText(wrapper), [
        DOCUMENT_TITLE,
        OFFICE_A,
        '2027年1月1日からの帳簿に適用する。',
        '1　入力担当者',
        '仕訳の入力は、領収書や請求書などの書類に基づいて、架空 太郎が行う。',
        '2　入力の期限',
        '入力担当者は、取引の日から2か月以内に仕訳を入力する。',
        '3　入力した内容の確認',
        '入力担当者は、仕訳を入力した日に内容を確認し、誤りがあれば速やかに訂正する。',
        '4　訂正と削除',
        'あとから誤りを見つけたときは、入力担当者が訂正または削除する。訂正・削除した日時と、変更前・変更後の内容は、会計アプリ「林檎の経理帳」の「訂正・削除の履歴」に残す。',
        '5　帳簿の保存',
        '入力担当者は、仕訳日記帳と総勘定元帳のデータを、事務所のパソコンに、法律で決められた期間保存する。その間は、画面と印刷ですぐに出せるようにしておく。',
      ]),
    ).toBeNull()

    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('架空の外付けディスク')
    expect(previewText(wrapper)).toContain(compact('データを、架空の外付けディスクに、法律で決められた期間保存する。'))
  })

  it('入力欄を出している間は、入れる内容の所を枠で囲む。空なら空の枠、入れると文字の入った枠になり、保存すると枠が消える', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A }])
    const blanks = () => wrapper.findAll('[aria-label="書類の見本"] [aria-label="空欄"]')
    const filled = () => wrapper.findAll('[aria-label="書類の見本"] .filled').map((frame) => frame.text())

    expect(blanks()).toHaveLength(2)
    expect(filled()).toEqual(['2027年1月1日', '取引の日から2か月以内'])

    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('架空の外付けディスク')
    expect(blanks()).toHaveLength(0)
    expect(filled()).toEqual(['2027年1月1日', '架空 太郎', '取引の日から2か月以内', '架空の外付けディスク'])

    await click(clickableByName(wrapper.get('main'), '保存'))
    expect(filled()).toEqual([])

    // 「修正」でも、入力欄を出している間は枠を出す
    await startEditing(wrapper, FIX)
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('')
    expect(blanks()).toHaveLength(1)
    expect(filled()).toEqual(['2027年1月1日', '取引の日から2か月以内', '架空の外付けディスク'])
    await click(clickableByName(wrapper.get('main'), '取り消し'))
    expect(filled()).toEqual([])

    // 次の書類は、日付が空
    await startEditing(wrapper, NEXT)
    expect(blanks()).toHaveLength(1)
    expect(filled()).toEqual(['架空 太郎', '取引の日から2か月以内', '架空の外付けディスク'])
    expect(previewText(wrapper)).toContain('から適用する。')
  })

  it('その他が空なら6の項目を出さず、書けば最後に6の項目で出る', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A }])

    expect(previewText(wrapper)).not.toContain('その他')

    await fieldByLabel(wrapper, OTHER_LABEL).setValue('領収書は月ごとに分ける。\n請求書は年ごとに分ける。')

    const text = previewText(wrapper)
    expect(firstMissingInOrder(text, ['5　帳簿の保存', '6　その他', '領収書は月ごとに分ける。', '請求書は年ごとに分ける。'])).toBeNull()
  })

  it('その他が空白だけなら6の項目を出さない', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A }])

    await fieldByLabel(wrapper, OTHER_LABEL).setValue('  \n ')

    expect(previewText(wrapper)).not.toContain('その他')
  })

  it('作成日を書かない', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])

    expect(previewText(wrapper)).not.toContain('5月10日')
    expect(previewText(wrapper)).not.toContain('作成')
  })

  it('2026年の年度でも、初めの書類は「2027年1月1日からの帳簿に適用する。」', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, year: 2026 }], () => new Date('2026-12-18T09:30:00+09:00'))

    expect(previewText(wrapper)).toContain(compact('2027年1月1日からの帳簿に適用する。'))
  })
})

// Issue 旧#73 の「仮に決めたこと」の1（案A）。足りない欄（空の欄）があっても「保存」を押せる。
// 押したときに、空の欄の下に理由を出し、保存しない（資産管理台帳と同じ動き）。保存済みの書類の「修正」で何も変えていない間は、今のまま押せない
describe('「保存」を押せるか', () => {
  function formAlerts(wrapper: VueWrapper): string[] {
    return procedureForm(wrapper)
      .findAll('[role="alert"]')
      .map((item) => textOf(item))
  }

  async function procedureCount(storage: Parameters<typeof readOfficeFile>[0]): Promise<number> {
    return (await readOfficeFile(storage, FOLDER_A)).procedures.length
  }

  it('まだ保存していなければ、担当者・保存場所が空の初めの値のままでも押せ、押すまで理由を出さない', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A }])

    expect(isSaveEnabled(wrapper)).toBe(true)
    expect(formAlerts(wrapper)).toEqual([])
  })

  it('担当者・保存場所が空のまま押すと、2つの欄の下に「担当者を入れてください」「保存場所を入れてください」を出して赤い枠にし、保存しない', async () => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A }])

    await click(saveButton(wrapper))
    await settle(store)

    expect(formAlerts(wrapper)).toEqual(['担当者を入れてください', '保存場所を入れてください'])
    for (const label of [OPERATOR_LABEL, LOCATION_LABEL]) {
      const field = fieldByLabel(wrapper, label)
      expect(field.classes(), label).toContain('has-error')
      expect(field.attributes('aria-invalid'), label).toBe('true')
      const reason = wrapper.get(`[id="${field.attributes('aria-describedby')}"]`)
      expect(reason.classes(), label).toContain('error-text')
    }
    expect(fieldByLabel(wrapper, FROM_LABEL).classes()).not.toContain('has-error')
    expect(await procedureCount(storage)).toBe(0)
    expect(isFormShown(wrapper)).toBe(true)
    expect(store.canUndo.value).toBe(false)
  })

  it('押して出た理由は、その欄に書くと消え、全部そろえて押すと保存する', async () => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A }])
    await click(saveButton(wrapper))
    expect(formAlerts(wrapper)).toEqual(['担当者を入れてください', '保存場所を入れてください'])

    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    expect(formAlerts(wrapper)).toEqual(['保存場所を入れてください'])
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('事務所のパソコン')
    expect(formAlerts(wrapper)).toEqual([])

    await click(saveButton(wrapper))
    await settle(store)

    expect((await readOfficeFile(storage, FOLDER_A)).procedures).toEqual([{ ...SAVED, deadline: '取引の日から2か月以内' }])
  })

  it('保存場所を空にしても押せ、押すと保存場所の欄だけに理由を出し、保存しない', async () => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A }])
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('事務所のパソコン')
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('')
    expect(isSaveEnabled(wrapper)).toBe(true)
    expect(formAlerts(wrapper)).toEqual([])

    await click(saveButton(wrapper))
    await settle(store)

    expect(formAlerts(wrapper)).toEqual(['保存場所を入れてください'])
    expect(await procedureCount(storage)).toBe(0)
  })

  it('「その他（自由記入）」で何も書いていなくても押せ、押すと書く欄の下に「入力の期限を入れてください」を出し、保存しない', async () => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A }])
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('事務所のパソコン')
    await fieldByLabel(wrapper, DEADLINE_LABEL).setValue('その他（自由記入）')
    expect(isSaveEnabled(wrapper)).toBe(true)
    expect(formAlerts(wrapper)).toEqual([])

    await click(saveButton(wrapper))
    await settle(store)

    expect(formAlerts(wrapper)).toEqual(['入力の期限を入れてください'])
    const free = freeDeadlineField(wrapper)
    if (free === null) throw new Error('「その他（自由記入）」の書く欄が出ていない')
    expect(free.classes()).toContain('has-error')
    expect(free.attributes('aria-invalid')).toBe('true')
    expect(await procedureCount(storage)).toBe(0)
  })

  it('「修正」では、何も変えていなければ押せず、変えると押せる', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])
    await startEditing(wrapper, FIX)
    expect(isSaveEnabled(wrapper)).toBe(false)

    await fieldByLabel(wrapper, OTHER_LABEL).setValue('架空の決まり')

    expect(isSaveEnabled(wrapper)).toBe(true)
  })

  it('「修正」で担当者を空にすると押せ、押すと担当者の欄に理由を出し、保存してある書類を変えない', async () => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])
    await startEditing(wrapper, FIX)

    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('')
    expect(isSaveEnabled(wrapper)).toBe(true)
    expect(formAlerts(wrapper)).toEqual([])
    await click(saveButton(wrapper))
    await settle(store)

    expect(formAlerts(wrapper)).toEqual(['担当者を入れてください'])
    expect((await readOfficeFile(storage, FOLDER_A)).procedures).toEqual([SAVED])
  })

  it('適用する日を空にしても押せ、押すと日付の欄の下に「適用する日を入れてください」を出し、保存しない', async () => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A }])
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('事務所のパソコン')
    await fieldByLabel(wrapper, FROM_LABEL).setValue('')
    expect(isSaveEnabled(wrapper)).toBe(true)
    expect(formAlerts(wrapper)).toEqual([])

    await click(saveButton(wrapper))
    await settle(store)

    expect(formAlerts(wrapper)).toEqual(['適用する日を入れてください'])
    const from = fieldByLabel(wrapper, FROM_LABEL)
    expect(from.classes()).toContain('has-error')
    expect(from.attributes('aria-invalid')).toBe('true')
    expect(await procedureCount(storage)).toBe(0)
  })

  it('押して理由を出したあと、「取り消し」で初めの値に戻すと、空の欄があっても理由を出さない', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A }])
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    await click(saveButton(wrapper))
    expect(formAlerts(wrapper)).toEqual(['保存場所を入れてください'])

    await click(clickableByName(wrapper.get('main'), '取り消し'))

    expect(valueOf(wrapper, OPERATOR_LABEL)).toBe('')
    expect(formAlerts(wrapper)).toEqual([])
  })

  // 年や月日を途中まで入れた日付の欄は、値が空になる（input type="date"）。押すと、空のときと同じ理由を出す
  it('適用する日を入れかけて空のまま欄を離れると、何も出さず、「保存」を押すと「適用する日を入れてください」を出して保存しない', async () => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A }])
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('事務所のパソコン')
    const from = fieldByLabel(wrapper, FROM_LABEL)

    ;(from.element as HTMLInputElement).focus()
    await from.setValue('')
    ;(from.element as HTMLInputElement).blur()
    await flushPromises()
    expect(formAlerts(wrapper)).toEqual([])
    expect(from.classes()).not.toContain('has-error')

    await click(saveButton(wrapper))
    await settle(store)

    expect(formAlerts(wrapper)).toEqual(['適用する日を入れてください'])
    expect(from.classes()).toContain('has-error')
    expect(await procedureCount(storage)).toBe(0)
  })
})

describe('初めての保存', () => {
  it('年度の1月1日の書類として office.json に入り、入力欄が文字だけになって「保存済み」が出る', async () => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A }])
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('事務所のパソコン')
    expect(textOf(wrapper.get('main'))).not.toContain(SAVED_MARK)

    await click(saveButton(wrapper))
    await settle(store)

    expect((await readOfficeFile(storage, FOLDER_A)).procedures).toEqual([{ ...SAVED, deadline: '取引の日から2か月以内' }])
    expect(isFormShown(wrapper)).toBe(false)
    expect(savedContent(wrapper)).toContain(SAVED_MARK)
  })

  it('年の途中で事業を始めたときは、適用する日を変えて保存でき、書類の文も変わる', async () => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A }])
    await fieldByLabel(wrapper, FROM_LABEL).setValue('2027-05-01')
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('事務所のパソコン')
    expect(previewText(wrapper)).toContain(compact('2027年5月1日からの帳簿に適用する。'))

    await click(saveButton(wrapper))
    await settle(store)

    expect((await readOfficeFile(storage, FOLDER_A)).procedures).toEqual([{ ...SAVED, from: '2027-05-01', deadline: '取引の日から2か月以内' }])
    expect(savedContent(wrapper)).toContain('2027年5月1日')
  })
})

describe('「修正」', () => {
  it('今の書類の内容が入った入力欄が開き、日付の欄から始まる', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])

    await startEditing(wrapper, FIX)

    expect(valueOf(wrapper, FROM_LABEL)).toBe('2027-01-01')
    expect(valueOf(wrapper, OPERATOR_LABEL)).toBe('架空 太郎')
    expect(document.activeElement).toBe(fieldByLabel(wrapper, FROM_LABEL).element)
    expect(textOf(wrapper.get('main'))).not.toContain(SAVED_MARK)
    expect(textOf(wrapper.get('main'))).not.toContain('そのまま残ります')
  })

  it('保存すると、今の書類を適用する日も含めて書き換え、書類は増えない', async () => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])
    await startEditing(wrapper, FIX)
    await fieldByLabel(wrapper, FROM_LABEL).setValue('2027-05-01')
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('架空の外付けディスク')

    await click(saveButton(wrapper))
    await settle(store)

    expect((await readOfficeFile(storage, FOLDER_A)).procedures).toEqual([{ ...SAVED, from: '2027-05-01', location: '架空の外付けディスク' }])
    expect(isFormShown(wrapper)).toBe(false)
    expect(hasPastSection(wrapper)).toBe(false)
  })

  // Issue 旧#73 の2「出すとき」と、保存のボタンの4画面の決まり（要件定義.md 3章）。間違いは、欄にいる間は何も出さず、
  // 欄を離れたときは赤い枠だけにし、理由の文は「保存」を押したときに出す。間違いの日付でも「保存」を押せ、押しても保存しない
  it('2つ目の書類の日付を1つ目より後でない日にすると、欄にいる間は何も出さず、離れると赤い枠だけにし、「保存」を押すと理由を出して保存しない', async () => {
    const procedures = [SAVED, { ...SAVED, from: '2027-05-10' }]
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A, procedures }])
    await startEditing(wrapper, FIX)
    const from = fieldByLabel(wrapper, FROM_LABEL)

    ;(from.element as HTMLInputElement).focus()
    await from.setValue('2027-01-01')
    expect(textOf(wrapper.get('main'))).not.toContain(compact('より後の日付を選んでください'))
    expect(from.classes()).not.toContain('has-error')
    expect(isSaveEnabled(wrapper)).toBe(true)

    ;(from.element as HTMLInputElement).blur()
    await flushPromises()
    expect(textOf(wrapper.get('main'))).not.toContain(compact('より後の日付を選んでください'))
    expect(from.classes()).toContain('has-error')
    expect(isSaveEnabled(wrapper)).toBe(true)

    await click(saveButton(wrapper))
    await settle(store)

    expect(textOf(wrapper.get('main'))).toContain(compact('2027年1月1日より後の日付を選んでください'))
    expect((await readOfficeFile(storage, FOLDER_A)).procedures).toEqual(procedures)
  })
})

describe('「次の書類を作る」', () => {
  it('今の内容が入り、日付だけ空の入力欄が開く。前の書類が残ることを知らせる', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])

    await startEditing(wrapper, NEXT)

    expect(valueOf(wrapper, FROM_LABEL)).toBe('')
    expect(valueOf(wrapper, OPERATOR_LABEL)).toBe('架空 太郎')
    expect(valueOf(wrapper, LOCATION_LABEL)).toBe('事務所のパソコン')
    expect(textOf(wrapper.get('main'))).toContain(compact('2027年1月1日からの書類は、そのまま残ります。'))
    // 日付が空の間は、理由を出さない。足りない欄があっても「保存」は押せる（Issue 旧#73 の「仮に決めたこと」の1）
    expect(textOf(wrapper.get('main'))).not.toContain('より後の日付')
    expect(textOf(wrapper.get('main'))).not.toContain('適用する日を入れてください')
    expect(isSaveEnabled(wrapper)).toBe(true)
  })

  it('日付が空のまま「保存」を押すと、日付の欄の下に「適用する日を入れてください」を出し、次の書類を足さない', async () => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])
    await startEditing(wrapper, NEXT)

    await click(saveButton(wrapper))
    await settle(store)

    expect(textOf(wrapper.get('main'))).toContain('適用する日を入れてください')
    expect(fieldByLabel(wrapper, FROM_LABEL).attributes('aria-invalid')).toBe('true')
    expect((await readOfficeFile(storage, FOLDER_A)).procedures).toEqual([SAVED])
  })

  it('来月からの日付で保存すると、次の書類が足され、前の書類は「過去の書類」に並ぶ', async () => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])
    await startEditing(wrapper, NEXT)
    await fieldByLabel(wrapper, FROM_LABEL).setValue('2027-06-01')
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('架空の外付けディスク')
    expect(previewText(wrapper)).toContain(compact('2027年6月1日から適用する。'))

    await click(saveButton(wrapper))
    await settle(store)

    expect((await readOfficeFile(storage, FOLDER_A)).procedures).toEqual([SAVED, { ...SAVED, from: '2027-06-01', location: '架空の外付けディスク' }])
    expect(pastNames(wrapper)).toEqual(['2027年1月1日から'])
    expect(selectedPastName(wrapper)).toBeNull()
    expect(savedContent(wrapper)).toContain('架空の外付けディスク')
  })

  it.each(['2027-01-01', '2026-12-01'])('前の書類より後でない日付（%s）なら、欄にいる間は何も出さず、離れると赤い枠だけにし、「保存」を押すと理由を出して次の書類を足さない', async (value) => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])
    await startEditing(wrapper, NEXT)
    const from = fieldByLabel(wrapper, FROM_LABEL)

    ;(from.element as HTMLInputElement).focus()
    await from.setValue(value)
    expect(textOf(wrapper.get('main'))).not.toContain(compact('より後の日付を選んでください'))
    expect(from.attributes('aria-invalid')).not.toBe('true')
    expect(isSaveEnabled(wrapper)).toBe(true)

    ;(from.element as HTMLInputElement).blur()
    await flushPromises()
    expect(textOf(wrapper.get('main'))).not.toContain(compact('より後の日付を選んでください'))
    expect(from.attributes('aria-invalid')).toBe('true')
    expect(from.classes()).toContain('has-error')
    expect(from.attributes('aria-describedby')).toBeUndefined()
    expect(isSaveEnabled(wrapper)).toBe(true)

    await click(saveButton(wrapper))
    await settle(store)

    // 理由の文は、共通の赤い理由の文の形（13px・500）
    const reason = wrapper.get(`[id="${from.attributes('aria-describedby')}"]`)
    expect(textOf(reason)).toBe(compact('2027年1月1日より後の日付を選んでください'))
    expect(reason.classes()).toContain('error-text')
    expect((await readOfficeFile(storage, FOLDER_A)).procedures).toEqual([SAVED])
  })

  it('押して出た理由は、同じ欄でまた入れ始めると消え、離れても赤い枠だけ。前の書類より後の日付にして離れると枠も消える', async () => {
    const { wrapper, store } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])
    await startEditing(wrapper, NEXT)
    const from = fieldByLabel(wrapper, FROM_LABEL)
    const element = from.element as HTMLInputElement
    element.focus()
    await from.setValue('2027-01-01')
    element.blur()
    await flushPromises()
    await click(saveButton(wrapper))
    await settle(store)
    expect(textOf(wrapper.get('main'))).toContain(compact('より後の日付を選んでください'))

    element.focus()
    await from.setValue('2026-12-01')
    expect(textOf(wrapper.get('main'))).not.toContain(compact('より後の日付を選んでください'))
    expect(from.classes()).not.toContain('has-error')
    element.blur()
    await flushPromises()
    expect(textOf(wrapper.get('main'))).not.toContain(compact('より後の日付を選んでください'))
    expect(from.classes()).toContain('has-error')

    element.focus()
    await from.setValue('2027-06-01')
    element.blur()
    await flushPromises()
    expect(textOf(wrapper.get('main'))).not.toContain(compact('より後の日付を選んでください'))
    expect(from.classes()).not.toContain('has-error')
    expect(isSaveEnabled(wrapper)).toBe(true)
  })

  it('入力欄を出している間は、「過去の書類」を押せない', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: [SAVED, { ...SAVED, from: '2027-03-15' }] }])
    await startEditing(wrapper, NEXT)

    expect(pastNames(wrapper)).toEqual(['2027年1月1日から'])
    expect(clickableByName(pastSection(wrapper), '2027年1月1日から').attributes('disabled')).toBeDefined()
    expect(selectedPastName(wrapper)).toBeNull()
  })
})

describe('印刷・PDF', () => {
  const SECOND: Procedure = { ...SAVED, from: '2027-03-15', operator: '架空 花子' }

  async function mountPrintable(procedures: Procedure[], receiver = printReceiver()) {
    const inner = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: YEAR }])
    await writeProcedures(inner, FOLDER_A, procedures)
    const mounted = await mountApp(withPrintReceiver(inner, receiver), NOW)
    await mounted.session.openBook(FOLDER_A)
    await flushPromises()
    await openPage(mounted.wrapper)
    return { ...mounted, receiver }
  }

  async function openPrintFrom(wrapper: VueWrapper, name: string): Promise<void> {
    await click(clickableByName(wrapper.get('main'), name))
    await flushPromises()
  }

  it.each([SAVE_PDF, PRINT])('「%s」を押すと、印刷も保存もせずに印刷の画面（「印刷・PDF　事務手続の書類」）を開く', async (name) => {
    const { wrapper, receiver } = await mountPrintable([SAVED])

    await openPrintFrom(wrapper, name)

    expect(printHeading(wrapper)).toBe(compact('印刷・PDF　事務手続の書類'))
    expect(receiver.pdfCalls).toEqual([])
    expect(receiver.printCalls).toEqual([])

    await click(clickableByName(printHeader(wrapper), `${PAGE_NAME}へ戻る`))
    await flushPromises()
    expect(printHeading(wrapper)).toBeNull()
    expect(textOf(wrapper.get('main').get('h1'))).toBe(PAGE_NAME)
  })

  it('左の設定に「用紙」は無く、入れるものは「ページ番号」「印刷した日」だけで、初めはどちらもオフ。書類が1つなら「書類」は無い', async () => {
    const { wrapper } = await mountPrintable([SAVED])
    await openPrintFrom(wrapper, PRINT)

    expect(selectNames(wrapper)).toEqual([])
    expect(checkboxStates(wrapper)).toEqual([
      ['ページ番号', false],
      ['印刷した日', false],
    ])
  })

  it('紙には帳票の名前・期間の行を出さず、書類の内容だけを出す。入れたものだけを足す', async () => {
    const { wrapper } = await mountPrintable([SAVED])
    await openPrintFrom(wrapper, PRINT)

    const before = paperText(wrapper)
    expect(before).toContain(compact(DOCUMENT_TITLE))
    expect(before).toContain(compact('架空 太郎が行う。'))
    expect(before).not.toContain(PAGE_NAME)
    expect(before).not.toContain(compact('2027年1月1日 〜 2027年12月31日'))
    expect(before).not.toContain('印刷日')
    expect(before).not.toContain('1/1')

    await toggleCheckbox(wrapper, '印刷した日')
    await toggleCheckbox(wrapper, 'ページ番号')

    const after = paperText(wrapper)
    expect(after).toContain(compact('印刷日 2027年5月10日'))
    expect(after).toContain('1/1')
  })

  it('書類が2つ以上なら「書類」を出し、画面で選んでいる書類を最初の値にする。変えると紙が変わる', async () => {
    const { wrapper } = await mountPrintable([SAVED, SECOND])
    await click(clickableByName(wrapper.get('main'), '2027年1月1日から'))

    await openPrintFrom(wrapper, PRINT)

    expect(selectNames(wrapper)).toEqual(['書類'])
    expect(optionTexts(selectByLabel(wrapper, '書類'))).toEqual(['2027年1月1日から', '2027年3月15日から'])
    expect(selectedText(selectByLabel(wrapper, '書類'))).toBe('2027年1月1日から')
    expect(paperText(wrapper)).toContain(compact('2027年1月1日からの帳簿に適用する。'))

    await chooseOption(wrapper, '書類', '2027年3月15日から')

    expect(paperText(wrapper)).toContain(compact('2027年3月15日から適用する。'))
    expect(paperText(wrapper)).toContain(compact('架空 花子が行う。'))
  })

  it('紙に出すのは保存してある内容で、画面で打ちかけの内容は出さない', async () => {
    const { wrapper } = await mountPrintable([SAVED])
    await startEditing(wrapper, FIX)
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('打ちかけ 次郎')
    await flushPromises()

    await openPrintFrom(wrapper, PRINT)

    expect(paperText(wrapper)).toContain(compact('架空 太郎が行う。'))
    expect(paperText(wrapper)).not.toContain(compact('打ちかけ 次郎'))
  })

  it('PDF の名前の初めの値は「2027年_事業所の名前_事務手続の書類.pdf」で、A4 縦で保存・印刷する', async () => {
    const { wrapper, receiver } = await mountPrintable([SAVED])
    await openPrintFrom(wrapper, SAVE_PDF)

    await savePdf(wrapper)
    await printPaper(wrapper)

    expect(receiver.pdfCalls).toEqual([{ name: `2027年_${OFFICE_A}_事務手続の書類.pdf`, orientation: 'portrait' }])
    expect(receiver.printCalls).toEqual([{ orientation: 'portrait' }])
  })

  describe('印刷の画面から戻ったときの、打ちかけの入力', () => {
    async function backFromPrint(wrapper: VueWrapper): Promise<void> {
      await click(clickableByName(printHeader(wrapper), `${PAGE_NAME}へ戻る`))
      await flushPromises()
    }

    // 「次の書類を作る」で、日付と担当者を変えた状態にする
    async function typeDraft(wrapper: VueWrapper): Promise<void> {
      await startEditing(wrapper, NEXT)
      await fieldByLabel(wrapper, FROM_LABEL).setValue('2027-06-01')
      await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 次郎')
      await flushPromises()
    }

    it.each([SAVE_PDF, PRINT])('「%s」を押して「‹」で戻ると、開いていた入力欄と値が押す前のまま残る。紙には保存してある内容だけを出す', async (name) => {
      const { wrapper, store } = await mountPrintable([SAVED])
      await typeDraft(wrapper)

      await openPrintFrom(wrapper, name)

      expect(paperText(wrapper)).toContain(compact('架空 太郎が行う。'))
      expect(paperText(wrapper)).not.toContain(compact('架空 次郎'))

      await backFromPrint(wrapper)

      expect(textOf(wrapper.get('main').get('h1'))).toBe(PAGE_NAME)
      expect(valueOf(wrapper, OPERATOR_LABEL)).toBe('架空 次郎')
      expect(valueOf(wrapper, FROM_LABEL)).toBe('2027-06-01')
      expect(textOf(wrapper.get('main'))).toContain('そのまま残ります')
      expect(isSaveEnabled(wrapper)).toBe(true)
      // 戻っただけでは保存しない
      expect(store.office.value?.procedures).toEqual([SAVED])
    })

    it('打ちかけの無いまま開いて戻ると、保存してある値のまま', async () => {
      const { wrapper } = await mountPrintable([SAVED])

      await openPrintFrom(wrapper, PRINT)
      await backFromPrint(wrapper)

      expect(savedContent(wrapper)).toContain(compact('架空 太郎'))
      expect(isFormShown(wrapper)).toBe(false)
    })

    it('印刷の画面を出したまま同じ帳簿を開き直すと、印刷の画面を閉じて出納帳を出し、この画面へ戻っても打ちかけの値を残さない', async () => {
      const { wrapper, session, store } = await mountPrintable([SAVED])
      await typeDraft(wrapper)
      await openPrintFrom(wrapper, PRINT)

      await session.openBook(FOLDER_A)
      await settle(store)

      expect(printHeading(wrapper)).toBeNull()
      expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
      await openPage(wrapper)
      expect(textOf(wrapper.get('main').get('h1'))).toBe(PAGE_NAME)
      expect(savedContent(wrapper)).toContain(compact('架空 太郎'))
      expect(isFormShown(wrapper)).toBe(false)
    })

    it('印刷の画面を出したまま別の帳簿に切り替えて戻ると、打ちかけの値を残さない', async () => {
      const inner = await storageWithLedgers([
        { name: OFFICE_A, filing: 'blue', year: YEAR },
        { name: OFFICE_B, filing: 'blue', year: YEAR },
      ])
      await writeProcedures(inner, FOLDER_A, [SAVED])
      await writeProcedures(inner, FOLDER_B, [{ ...SAVED, operator: '架空 花子' }])
      const { wrapper, session, store } = await mountApp(withPrintReceiver(inner, printReceiver()), NOW)
      await session.openBook(FOLDER_A)
      await flushPromises()
      await openPage(wrapper)
      await typeDraft(wrapper)
      await openPrintFrom(wrapper, PRINT)

      await session.openBook(FOLDER_B)
      await settle(store)

      expect(printHeading(wrapper)).toBeNull()
      expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
      await openPage(wrapper)
      expect(savedContent(wrapper)).toContain(compact('架空 花子'))
      expect(isFormShown(wrapper)).toBe(false)

      await session.openBook(FOLDER_A)
      await settle(store)

      await openPage(wrapper)
      expect(savedContent(wrapper)).toContain(compact('架空 太郎'))
      expect(isFormShown(wrapper)).toBe(false)
    })

    it.each([true, false])('別の画面へ移っても、書類の画面に戻ると、開いていた入力欄と打ちかけの値が残っている（印刷の画面から: %s）', async (isFromPrint) => {
      const { wrapper, session, store } = await mountPrintable([SAVED])
      await typeDraft(wrapper)
      if (isFromPrint) await openPrintFrom(wrapper, PRINT)

      session.navigate('journal')
      await flushPromises()
      await openPage(wrapper)

      expect(printHeading(wrapper)).toBeNull()
      expect(valueOf(wrapper, OPERATOR_LABEL)).toBe('架空 次郎')
      expect(valueOf(wrapper, FROM_LABEL)).toBe('2027-06-01')
      // 移っただけでは保存しない
      expect(store.office.value?.procedures).toEqual([SAVED])
    })
  })

  it('年が4桁でない日付は、欄を離れると赤い枠だけにし、「保存」を押せ、押すと理由を出して保存しない', async () => {
    const { wrapper, store } = await mountPrintable([SAVED])
    await startEditing(wrapper, NEXT)
    const from = fieldByLabel(wrapper, FROM_LABEL)
    ;(from.element as HTMLInputElement).focus()
    await from.setValue('0026-06-01')
    expect(textOf(wrapper.get('main'))).not.toContain('年は4桁の数字で入れてください')

    // 欄を離れる（フォーカスがほかへ移る。別のウインドウへ移っただけの blur では、離れたことにしない）
    ;(from.element as HTMLInputElement).blur()
    await flushPromises()
    expect(textOf(wrapper.get('main'))).not.toContain('年は4桁の数字で入れてください')
    expect(from.classes()).toContain('has-error')
    expect(isSaveEnabled(wrapper)).toBe(true)

    await click(saveButton(wrapper))
    await settle(store)

    expect(textOf(wrapper.get('main'))).toContain('年は4桁の数字で入れてください')
    expect(store.office.value?.procedures).toEqual([SAVED])
  })

  describe('ページに分けたとき', () => {
    // 紙の本文の高さと行の高さを差し替える（happy-dom では高さが測れないため）。本文は 100、行は 30 なので、1ページに3行まで入る。
    // tallRows に入れた文字の行だけ、その高さにする。折り返した行は、1行に LINE_LENGTH 文字ずつとして、文字の位置を返す。
    // 文字も子の要素も無い行は、ブラウザと同じく高さ0にする（空行の高さは、行の中の改行の要素が作る）
    const BODY_HEIGHT = 100
    const ROW_HEIGHT = 30
    const LINE_LENGTH = 10
    // 改行の無い35文字の段落。折り返すと4行（10・10・10・5文字）
    const LONG = '架空の事業所では領収書を月ごとの封筒に入れて七年間事務所の棚で保存する。'
    const LONG_LINES = [LONG.slice(0, 10), LONG.slice(10, 20), LONG.slice(20, 30), LONG.slice(30)]
    // 書類の題・事業所の名前・適用する日と、1〜5の節（どれも見出しと本文の2行）の行
    const HEAD_ROWS = [compact(DOCUMENT_TITLE), OFFICE_A, compact('2027年1月1日からの帳簿に適用する。')]
    const SECTION_PAGES = [
      ['1入力担当者', compact('仕訳の入力は、領収書や請求書などの書類に基づいて、架空 太郎が行う。')],
      ['2入力の期限', compact('入力担当者は、取引の翌月末までに仕訳を入力する。')],
      ['3入力した内容の確認', compact('入力担当者は、仕訳を入力した日に内容を確認し、誤りがあれば速やかに訂正する。')],
      [
        '4訂正と削除',
        compact(
          'あとから誤りを見つけたときは、入力担当者が訂正または削除する。訂正・削除した日時と、変更前・変更後の内容は、会計アプリ「林檎の経理帳」の「訂正・削除の履歴」に残す。',
        ),
      ],
      ['5帳簿の保存', compact('入力担当者は、仕訳日記帳と総勘定元帳のデータを、事務所のパソコンに、法律で決められた期間保存する。その間は、画面と印刷ですぐに出せるようにしておく。')],
    ]
    const tallRows = new Map<string, number>()
    let rects: MockInstance<Element['getBoundingClientRect']>
    let charRects: MockInstance<Range['getBoundingClientRect']>

    beforeEach(() => {
      tallRows.clear()
      rects = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
        if (this.hasAttribute('data-print-body')) return new DOMRect(0, 0, 0, BODY_HEIGHT)
        if (!this.hasAttribute('data-print-row')) return new DOMRect(0, 0, 0, 0)
        if (this.textContent === '' && this.childElementCount === 0) return new DOMRect(0, 0, 0, 0)
        return new DOMRect(0, 0, 0, tallRows.get(this.textContent ?? '') ?? ROW_HEIGHT)
      })
      charRects = vi.spyOn(Range.prototype, 'getBoundingClientRect').mockImplementation(function (this: Range) {
        return new DOMRect(0, Math.floor(this.startOffset / LINE_LENGTH) * ROW_HEIGHT, 10, ROW_HEIGHT)
      })
    })
    afterEach(() => {
      rects.mockRestore()
      charRects.mockRestore()
    })

    async function mountPaper(other: string) {
      const mounted = await mountPrintable([{ ...SAVED, other }])
      await openPrintFrom(mounted.wrapper, PRINT)
      return mounted
    }

    it('改行を含む「その他」が1ページに収まらないときは、行と行の間で2ページ目に続け、どの行も順番どおり1回ずつ出す', async () => {
      const { wrapper } = await mountPaper('一つ目の決まり\n二つ目の決まり\n三つ目の決まり\n四つ目の決まり')

      const printed = printedPageRows(wrapper)
      // 節は1ページに1つずつ（見出しと本文の2行で、次の節の2行は入らない）。「その他」は5行なので、新しいページから始めて行の間で分ける
      expect(printed).toEqual([HEAD_ROWS, ...SECTION_PAGES, ['6その他', '一つ目の決まり', '二つ目の決まり'], ['三つ目の決まり', '四つ目の決まり']])
      expect(await previewPageRows(wrapper)).toEqual(printed)
    })

    it('「その他」の空行は、文字の無い1行として紙に残り、ページ分けの高さに入る', async () => {
      const { wrapper } = await mountPaper('一行目\n\n三行目')

      const printed = printedPageRows(wrapper)
      // 見出し・一行目・空行で3行。三行目は次のページ（空行に高さが無ければ、同じページに入る）
      expect(printed.slice(6)).toEqual([['6その他', '一行目', ''], ['三行目']])
      expect(await previewPageRows(wrapper)).toEqual(printed)
      // 印刷・PDF 用のページの空行も、1行分の高さを持つ
      const emptyRows = Array.from(wrapper.get('[data-print-pages]').element.querySelectorAll('[data-print-row]')).filter((row) => row.textContent === '')
      expect(emptyRows.map((row) => row.getBoundingClientRect().height)).toEqual([ROW_HEIGHT])
    })

    it('空行の無い「その他」は、空の行を出さない', async () => {
      const { wrapper } = await mountPaper('一行目\n三行目')

      expect(printedPageRows(wrapper).slice(6)).toEqual([['6その他', '一行目', '三行目']])
    })

    it('改行の無い段落が本文より高いときは、折り返した行と行の間で分け、段落の末尾まで順に1回ずつ出す', async () => {
      tallRows.set(LONG, 120)
      const { wrapper } = await mountPaper(LONG)

      const printed = printedPageRows(wrapper)
      // 節は新しいページから始まり、見出しと2行で1ページ。残りの2行は次のページ
      expect(printed.slice(6)).toEqual([['6その他', LONG_LINES[0], LONG_LINES[1]], [LONG_LINES[2], LONG_LINES[3]]])
      expect(printed.slice(6).flat().slice(1).join('')).toBe(LONG)
      expect(await previewPageRows(wrapper)).toEqual(printed)
    })

    it('段落だけなら本文の高さに収まっても、見出しと合わせて収まらないときは、見出しと最初の行を同じページに出し、続きを折り返した行の間で次のページへ送る', async () => {
      tallRows.set(LONG, 90)
      const { wrapper } = await mountPaper(LONG)

      const printed = printedPageRows(wrapper)
      // 見出し30と、1行22.5の3行で97.5。4行目は次のページ（見出しだけのページを作らない）
      expect(printed.slice(6)).toEqual([['6その他', LONG_LINES[0], LONG_LINES[1], LONG_LINES[2]], [LONG_LINES[3]]])
      expect(printed.slice(6).flat().slice(1).join('')).toBe(LONG)
      expect(await previewPageRows(wrapper)).toEqual(printed)
    })

    it('見出しと合わせて本文の高さに収まる段落は、折り返していても分けない', async () => {
      tallRows.set(LONG, 60)
      const { wrapper } = await mountPaper(LONG)

      const printed = printedPageRows(wrapper)
      expect(printed.slice(6)).toEqual([['6その他', LONG]])
      expect(await previewPageRows(wrapper)).toEqual(printed)
    })
  })
})

describe('過去の書類', () => {
  const SECOND: Procedure = { ...SAVED, from: '2027-03-15', operator: '架空 花子' }

  it.each<[string, Procedure[]]>([
    ['まだ無い', []],
    ['1つだけ', [SAVED]],
  ])('書類が%sなら、「過去の書類」を出さない', async (_label, list) => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: list }])

    expect(hasPastSection(wrapper)).toBe(false)
  })

  it('最後の書類のほかを、新しいものから並べる', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: [SAVED, SECOND, { ...SAVED, from: '2027-06-01' }] }])

    expect(pastNames(wrapper)).toEqual(['2027年3月15日から', '2027年1月1日から'])
  })

  it('初めは、最後の書類の内容を出す', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: [SAVED, SECOND] }])

    expect(selectedPastName(wrapper)).toBeNull()
    expect(hasClickable(wrapper.get('main'), BACK_TO_LATEST)).toBe(false)
    expect(savedContent(wrapper)).toContain(compact('架空 花子'))
    expect(previewText(wrapper)).toContain(compact('2027年3月15日から適用する。'))
    expect(previewText(wrapper)).not.toContain(compact('からの帳簿に適用する。'))
  })

  it('過去の書類を押すと、その内容が見るだけで出て、「修正」「次の書類を作る」は出ない', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: [SAVED, SECOND] }])

    await click(clickableByName(wrapper.get('main'), '2027年1月1日から'))

    expect(selectedPastName(wrapper)).toBe('2027年1月1日から')
    expect(savedContent(wrapper)).toContain(compact('架空 太郎'))
    expect(previewText(wrapper)).toContain(compact('2027年1月1日からの帳簿に適用する。'))
    expect(previewText(wrapper)).toContain(compact('架空 太郎が行う。'))
    expect(isFormShown(wrapper)).toBe(false)
    for (const name of [FIX, NEXT]) expect(hasClickable(wrapper.get('main'), name)).toBe(false)
  })

  it('「最新の書類に戻る」で最後の書類に戻ると、また修正できる', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: [SAVED, SECOND] }])
    await click(clickableByName(wrapper.get('main'), '2027年1月1日から'))

    await click(clickableByName(wrapper.get('main'), BACK_TO_LATEST))
    expect(savedContent(wrapper)).toContain(compact('架空 花子'))

    await startEditing(wrapper, FIX)
    await fieldByLabel(wrapper, OTHER_LABEL).setValue('架空の決まり')
    expect(isSaveEnabled(wrapper)).toBe(true)
  })

})

describe('確定済みの年度', () => {
  it('見るだけで、入力も保存もできない', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: YEAR }])
    await writeProcedures(storage, FOLDER_A, [SAVED])
    await editYearFile(storage, FOLDER_A, YEAR, (year) => ({ ...year, status: 'closed', closedAt: '2028-03-01T10:00:00+09:00' }))
    const { wrapper, session } = await mountApp(storage, NOW)
    await session.openBook(FOLDER_A)
    await flushPromises()
    await openPage(wrapper)

    expect(savedContent(wrapper)).toContain(compact('架空 太郎'))
    expect(isFormShown(wrapper)).toBe(false)
    for (const name of [FIX, NEXT]) expect(hasClickable(wrapper.get('main'), name)).toBe(false)
    expect(previewText(wrapper)).toContain(compact('架空 太郎が行う。'))
  })
})

describe('1月1日を過ぎても、まだ保存していないときの案内', () => {
  it('2027年の年度を5月に開き、書類が無ければ、見出しの下に案内を出し、保存すると消える', async () => {
    const { wrapper, store } = await mountPage([{ name: OFFICE_A }])

    expect(textOf(wrapper.get('main'))).toContain(compact(`2027${LATE_NOTICE}`))
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)

    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('事務所のパソコン')
    await click(saveButton(wrapper))
    await settle(store)

    expect(textOf(wrapper.get('main'))).not.toContain(compact(LATE_NOTICE))
  })

  it('書類があれば出さない', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])

    expect(textOf(wrapper.get('main'))).not.toContain(compact(LATE_NOTICE))
  })

  it('2027年の年度を1月1日に開いたときは出さない', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A }], () => new Date('2027-01-01T09:30:00+09:00'))

    expect(textOf(wrapper.get('main'))).not.toContain(compact(LATE_NOTICE))
  })

  it('2026年の年度では、2027年に開いても案内を出さず、いつから使うかと繰越で引き継がれることを出す', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, year: 2026 }], () => new Date('2027-05-10T09:30:00+09:00'))

    expect(textOf(wrapper.get('main'))).not.toContain(compact(LATE_NOTICE))
    expect(textOf(wrapper.get('main'))).toContain(compact('2027年の帳簿から使います。ここで作った書類は繰越すれば引き継がれます。'))
  })

  it('2027年の年度では、繰越で引き継がれることを出さない', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A }])

    expect(textOf(wrapper.get('main'))).not.toContain(compact('繰越すれば引き継がれます'))
  })

  it('2026年の年度を2026年中に開いたときは出さない', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, year: 2026 }], () => new Date('2026-12-18T09:30:00+09:00'))

    expect(textOf(wrapper.get('main'))).not.toContain(compact(LATE_NOTICE))
  })
})

describe('取り消し', () => {
  // Issue 旧#73 の3 の例外。事務手続の書類は「やめる」にせず「取り消し」のまま。並びは左が「取り消し」、右が「保存」
  it('入力欄の下のボタンは、左から「取り消し」「保存」', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])
    await startEditing(wrapper, FIX)

    const names = wrapper
      .get('main form')
      .findAll('button')
      .map((button) => textOf(button))
      .filter((name) => ['取り消し', 'やめる', '保存'].includes(name))
    expect(names).toEqual(['取り消し', '保存'])
  })

  it.each([FIX, NEXT] as const)('「%s」で開いた入力欄の「取り消し」は、打ちかけの値を捨てて文字だけの表示に戻し、帳簿は変えない', async (name) => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])
    await startEditing(wrapper, name)
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 花子')

    await click(clickableByName(wrapper.get('main'), '取り消し'))
    await settle(store)

    expect(isFormShown(wrapper)).toBe(false)
    expect(savedContent(wrapper)).toContain(compact('架空 太郎'))
    expect(previewText(wrapper)).toContain(compact('架空 太郎が行う。'))
    expect((await readOfficeFile(storage, FOLDER_A)).procedures).toEqual([SAVED])
    // もう一度開いても、捨てた値は残っていない
    await startEditing(wrapper, name)
    expect(valueOf(wrapper, OPERATOR_LABEL)).toBe('架空 太郎')
  })

  it('まだ保存していなければ、「取り消し」で初めの値に戻る', async () => {
    const { wrapper } = await mountPage([{ name: OFFICE_A }])
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    await fieldByLabel(wrapper, LOCATION_LABEL).setValue('架空の外付けディスク')

    await click(clickableByName(wrapper.get('main'), '取り消し'))

    expect(valueOf(wrapper, OPERATOR_LABEL)).toBe('')
    expect(valueOf(wrapper, LOCATION_LABEL)).toBe('')
  })

  it('保存は command + Z で戻り、画面も保存の前の内容になる', async () => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])
    await startEditing(wrapper, NEXT)
    await fieldByLabel(wrapper, FROM_LABEL).setValue('2027-06-01')
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 花子')
    await click(saveButton(wrapper))
    await settle(store)

    await press('z', { metaKey: true })
    await settle(store)

    expect((await readOfficeFile(storage, FOLDER_A)).procedures).toEqual([SAVED])
    expect(savedContent(wrapper)).toContain(compact('架空 太郎'))
    expect(hasPastSection(wrapper)).toBe(false)
  })

  it.each([true, false])('入力欄を開いているときの command + Z は、入力欄を閉じるだけで、帳簿は戻さない（打ちかけがある: %s）', async (hasDraft) => {
    const { wrapper, storage, store } = await mountPage([{ name: OFFICE_A, procedures: [SAVED] }])
    await startEditing(wrapper, FIX)
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 花子')
    await click(saveButton(wrapper))
    await settle(store)
    await startEditing(wrapper, FIX)
    if (hasDraft) await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 次郎')

    await press('z', { metaKey: true })
    await settle(store)

    expect(savedContent(wrapper)).toContain(compact('架空 花子'))
    expect((await readOfficeFile(storage, FOLDER_A)).procedures).toEqual([{ ...SAVED, operator: '架空 花子' }])
    expect(store.canUndo.value).toBe(true)
  })
})

describe('開き直しと、帳簿の切り替え', () => {
  it('保存した内容は office.json に残り、store とセッションを作り直して開き直しても出る', async () => {
    const storage = await storageWithLedgers([{ name: OFFICE_A, filing: 'blue', year: YEAR }])
    const first = await mountApp(storage, NOW)
    await first.session.openBook(FOLDER_A)
    await flushPromises()
    await openPage(first.wrapper)
    await fieldByLabel(first.wrapper, OPERATOR_LABEL).setValue('架空 太郎')
    await fieldByLabel(first.wrapper, LOCATION_LABEL).setValue('事務所のパソコン')
    await fieldByLabel(first.wrapper, DEADLINE_LABEL).setValue('その他（自由記入）')
    const free = freeDeadlineField(first.wrapper)
    if (free === null) throw new Error('「その他（自由記入）」を選んでも書く欄が出ない')
    await free.setValue('取引の日から1週間以内')
    await fieldByLabel(first.wrapper, OTHER_LABEL).setValue('架空の決まり')
    await click(saveButton(first.wrapper))
    await settle(first.store)
    first.wrapper.unmount()

    // 起動すると、最後に開いた帳簿が出納帳で開く。メニューからこの画面へ移る
    const second = await mountApp(storage, NOW)

    expect(textOf(second.wrapper.get('main').get('h1'))).toBe('出納帳')
    await openPage(second.wrapper)
    expect(textOf(second.wrapper.get('main').get('h1'))).toBe(PAGE_NAME)
    expect(second.store.office.value?.procedures).toEqual([{ ...SAVED, deadline: '取引の日から1週間以内', other: '架空の決まり' }])
    await startEditing(second.wrapper, FIX)
    expect(valueOf(second.wrapper, OPERATOR_LABEL)).toBe('架空 太郎')
    expect(valueOf(second.wrapper, DEADLINE_LABEL)).toBe('その他（自由記入）')
    expect(freeDeadlineField(second.wrapper)?.element.value).toBe('取引の日から1週間以内')
    expect(valueOf(second.wrapper, OTHER_LABEL)).toBe('架空の決まり')
    expect(previewText(second.wrapper)).toContain(compact('入力担当者は、取引の日から1週間以内に仕訳を入力する。'))
  })

  it('同じ帳簿を開き直すと、打ちかけの値と選んでいた書類を残さない', async () => {
    const SECOND: Procedure = { ...SAVED, from: '2027-03-15', operator: '架空 花子' }
    const { wrapper, session, store } = await mountPage([{ name: OFFICE_A, procedures: [SAVED, SECOND] }])
    await startEditing(wrapper, FIX)
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 次郎')

    await session.openBook(FOLDER_A)
    await settle(store)

    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
    await openPage(wrapper)
    expect(textOf(wrapper.get('main').get('h1'))).toBe(PAGE_NAME)
    expect(savedContent(wrapper)).toContain(compact('架空 花子'))
    expect(selectedPastName(wrapper)).toBeNull()
    expect(isFormShown(wrapper)).toBe(false)
  })

  it('前の書類を選んだまま同じ帳簿を開き直すと、最後の書類を選んだ形に戻る', async () => {
    const SECOND: Procedure = { ...SAVED, from: '2027-03-15', operator: '架空 花子' }
    const { wrapper, session } = await mountPage([{ name: OFFICE_A, procedures: [SAVED, SECOND] }])
    await click(clickableByName(wrapper.get('main'), '2027年1月1日から'))

    await session.openBook(FOLDER_A)
    await flushPromises()
    await openPage(wrapper)

    expect(selectedPastName(wrapper)).toBeNull()
    expect(hasClickable(wrapper.get('main'), FIX)).toBe(true)
  })

  it('別の帳簿に切り替えると、前の帳簿の内容と打ちかけの値を残さず、切り替えた帳簿の内容を出す', async () => {
    const SECOND: Procedure = { ...SAVED, from: '2027-03-15', operator: '架空 花子' }
    const { wrapper, session, storage, store } = await mountPage([
      { name: OFFICE_A, procedures: [SAVED, SECOND] },
      { name: OFFICE_B },
    ])
    await startEditing(wrapper, FIX)
    await fieldByLabel(wrapper, OPERATOR_LABEL).setValue('架空 次郎')

    await session.openBook(FOLDER_B)
    await settle(store)

    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
    await openPage(wrapper)
    expect(textOf(wrapper.get('main').get('h1'))).toBe(PAGE_NAME)
    expect(store.office.value?.name).toBe(OFFICE_B)
    expect(valueOf(wrapper, OPERATOR_LABEL)).toBe('')
    expect(valueOf(wrapper, LOCATION_LABEL)).toBe('')
    expect(hasPastSection(wrapper)).toBe(false)
    expect(previewText(wrapper)).toContain(compact(OFFICE_B))
    expect(previewText(wrapper)).not.toContain(compact('架空 花子'))
    expect(previewText(wrapper)).not.toContain(compact('架空 次郎'))
    // 切り替えた帳簿は書類がまだ無いので、空の欄があっても「保存」を押せ、押すまで理由を出さない
    expect(isSaveEnabled(wrapper)).toBe(true)
    expect(procedureForm(wrapper).findAll('[role="alert"]')).toEqual([])
    // 切り替えの前の打ちかけは、どちらの帳簿にも書かない
    expect((await readOfficeFile(storage, FOLDER_A)).procedures).toEqual([SAVED, SECOND])
    expect((await readOfficeFile(storage, FOLDER_B)).procedures).toEqual([])
    expect(hasClickable(wrapper.get('nav'), PAGE_NAME)).toBe(true)
  })

  it('白色申告の帳簿に切り替えると、この画面を出さず、メニューからも消える', async () => {
    const { wrapper, session } = await mountPage([{ name: OFFICE_A }, { name: OFFICE_B, filing: 'white' }])

    await session.openBook(FOLDER_B)
    await flushPromises()

    expect(textOf(wrapper.get('main').get('h1'))).toBe('出納帳')
    expect(menuNames(wrapper)).not.toContain(PAGE_NAME)
  })
})
