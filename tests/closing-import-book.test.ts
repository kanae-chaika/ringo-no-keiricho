import { describe, expect, it } from 'vitest'
import { buildImportedBook, importBalanceDiffs, importNameRowsOf, initialImportChoices } from '@core/closing'
import type { ImportAccountChoice, ImportBookContext, ImportBookResult, ImportSource, ImportStop } from '@core/closing'
import { createOfficeFile, createYearFile, parseOfficeFile, parseYearFile, readTien, serializeOfficeFile, serializeYearFile } from '@core/io'
import { commitYearChange, compareImportedTrialBalance } from '@core/ledger'
import type { LedgerFiles } from '@core/ledger'
import type { PendingVoucher, YearFile } from '@core/model'
import { IMPORT_AT, IMPORT_YEAR, accountByName, accountIdOf, importedEntry, importedJournal, importedLine, importedVoucher, resolveByName, simpleVoucher } from './fixtures/importBook'
import { TIEN_CODE, assetOnlyTienSpec, buildTienBytes, createTienSpec, findTienAccount, importableTienSpec, tienSide } from './fixtures/tienFile'
import type { TienSpec, TienSubAccountSpec } from './fixtures/tienFile'

// 読み取った内容と、使う人が決めた当て先から、帳簿に入れる内容を1つにまとめる（Issue 旧#59、要件定義.md 7章）。
// 取り込み先は、作ったばかりの 2025年の帳簿（伝票なし、開始残高は全部0円）。取り込むファイルは、テストの中で組み立てた架空のもの。

const DEVICE_ID = 'd_1a2b3c4d5e6f'

function createFiles(changeYear: (year: YearFile) => YearFile = (year) => year): LedgerFiles {
  const office = createOfficeFile({ year: IMPORT_YEAR, name: '架空商店', deviceId: DEVICE_ID, now: IMPORT_AT, random: () => 0.5 })
  return { office, year: changeYear(createYearFile({ office, year: IMPORT_YEAR, filing: 'blue', deviceId: DEVICE_ID, now: IMPORT_AT })) }
}

// 呼ぶたびに違う ID を作る
function context(): ImportBookContext {
  let count = 0
  const next = (prefix: string) => (): string => `${prefix}_imp${String(++count).padStart(9, '0')}`
  return { at: IMPORT_AT, newVoucherId: next('v'), newAccountId: (kind) => next(kind === 'account' ? 'k' : 's')(), newAssetId: next('a'), newDescriptionId: next('t') }
}

function tienSource(change: (spec: TienSpec) => void = () => {}, base: () => TienSpec = importableTienSpec): ImportSource {
  const spec = base()
  change(spec)
  const result = readTien(buildTienBytes(spec))
  if (!result.ok) throw new Error(`断られた: ${result.rejection.kind}（${result.rejection.message}）`)
  return { type: 'tien', book: result.value }
}

// 仕訳が3件の書き出しテキストを読んだ結果
function textSource(): ImportSource {
  return {
    type: 'text',
    journal: importedJournal([
      simpleVoucher(1, '2025-01-08', '消耗品費', '現金', 1280),
      simpleVoucher(2, '2025-01-15', '現金', '売上高', 220000),
      simpleVoucher(3, '2025-02-10', '通信費', '現金', 8000),
    ]),
  }
}

// 初めの当て先のまま（変えるものだけ changes に入れる）
function build(files: LedgerFiles, source: ImportSource, changes: Record<string, ImportAccountChoice> = {}): ImportBookResult {
  const choices = initialImportChoices(importNameRowsOf(source, files.year))
  for (const [name, choice] of Object.entries(changes)) choices.set(name, choice)
  return buildImportedBook(files, source, choices, context())
}

function succeeded(result: ImportBookResult): Extract<ImportBookResult, { ok: true }> {
  if (!result.ok) throw new Error(`止まった: ${JSON.stringify(result.report.stops)}`)
  return result
}

function stopKinds(result: ImportBookResult): ImportStop['kind'][] {
  return result.report.stops.map((stop) => stop.kind)
}

function stopOf<K extends ImportStop['kind']>(result: ImportBookResult, kind: K): Extract<ImportStop, { kind: K }> {
  const found = result.report.stops.find((stop): stop is Extract<ImportStop, { kind: K }> => stop.kind === kind)
  if (found === undefined) throw new Error(`止める理由 ${kind} が無い: ${JSON.stringify(result.report.stops)}`)
  return found
}

// 伝票の行に、その勘定科目の、その金額があるか
function hasEntry(voucher: PendingVoucher, accountId: string, amount: number): boolean {
  return voucher.lines.some((line) => [line.debit, line.credit].some((entry) => entry !== null && entry.accountId === accountId && entry.amount === amount))
}

// 開いている帳簿を置き換える所と同じに、番号・記帳日・履歴を入れる
function commit(files: LedgerFiles, year: Extract<ImportBookResult, { ok: true }>['year']): YearFile {
  let batch = 0
  return commitYearChange(files.year, year, { at: IMPORT_AT, by: DEVICE_ID, cause: 'import', voucherEditUnit: 'voucher', newBatchId: () => `b_imp${String(++batch).padStart(9, '0')}` })
}

describe('「表示」を外した勘定科目', () => {
  it('仕訳が無くても、開始残高が入れば、勘定科目と補助科目の「表示」を、年度と事業所の両方で付ける', () => {
    const files = createFiles()
    const hidden: LedgerFiles = {
      office: { ...files.office, accounts: files.office.accounts.map((account) => ({ ...account, visible: false })) },
      year: { ...files.year, accounts: files.year.accounts.map((account) => ({ ...account, visible: false })) },
    }

    const result = succeeded(build(hidden, tienSource()))

    const opened = result.year.accounts.filter((account) => account.opening !== 0)
    expect(opened.length).toBeGreaterThan(0)
    expect(opened.filter((account) => !account.visible || account.subAccounts.some((sub) => sub.opening !== 0 && !sub.visible))).toEqual([])
    const openedIds = new Set(opened.map((account) => account.id))
    expect(result.office.accounts.filter((account) => openedIds.has(account.id) && !account.visible)).toEqual([])
    // 仕訳も開始残高も無い勘定科目は、外したまま
    expect(result.year.accounts.some((account) => !account.visible)).toBe(true)
  })
})

describe('書き出しテキストを取り込む', () => {
  it('伝票は kind が import、origin が ringo と行番号で、番号と記帳日はまだ無い。office.json は変えない', () => {
    const files = createFiles()

    const result = succeeded(build(files, textSource()))

    expect(result.year.vouchers.map((voucher) => [voucher.kind, voucher.origin, voucher.no, voucher.enteredAt, voucher.draft])).toEqual(
      [1, 2, 3].map((line) => ['import', { source: 'ringo', line }, null, null, false]),
    )
    expect(result.office).toBe(files.office)
    expect(result.report.stops).toEqual([])
    expect(result.report.comparison).toBe('matched')
    expect(result.report.counts).toEqual({ vouchers: 3, skippedVouchers: { nonPositiveNo: 0, zeroAmounts: 0 }, movedClosings: 0, accounts: 4, subAccounts: 0, descriptions: null, openings: null, assets: null })
  })

  it('置き換える所の番号付けを通すと、伝票番号は1から付き、保存の検査を通る', () => {
    const files = createFiles()

    const committed = commit(files, succeeded(build(files, textSource())).year)

    expect(committed.vouchers.map((voucher) => voucher.no)).toEqual([1, 2, 3])
    expect(committed.lastVoucherNo).toBe(3)
    expect(serializeYearFile(committed).ok).toBe(true)
  })

  it('渡された2つのファイルと、読み取った内容は書き換えない', () => {
    const files = createFiles()
    const source = tienSource()
    const before = JSON.stringify({ files, source })

    succeeded(build(files, source))

    expect(JSON.stringify({ files, source })).toBe(before)
  })
})

describe('取り込みを止める条件', () => {
  const voucher = { id: 'v_aaaaaaaaaaa1', no: 1, date: '2025-04-01', closing: false, kind: 'transfer', draft: false, origin: null, businessPercent: null } as const

  it('伝票が1件でもある年度には取り込まず、ファイルを返さない', () => {
    const files = createFiles((year) => ({
      ...year,
      lastVoucherNo: 1,
      vouchers: [
        {
          ...voucher,
          lines: [
            {
              debit: { accountId: accountIdOf(year, '現金'), accountName: '現金', subAccountId: null, subAccountName: null, amount: 5000 },
              credit: { accountId: accountIdOf(year, '売上高'), accountName: '売上高', subAccountId: null, subAccountName: null, amount: 5000 },
              text: '架空の売上',
            },
          ],
          createdAt: IMPORT_AT,
          enteredAt: IMPORT_AT,
          updatedAt: IMPORT_AT,
        },
      ],
    }))

    const result = build(files, textSource())

    expect(result.ok).toBe(false)
    expect(stopKinds(result)).toEqual(['hasVouchers'])
    expect(result.report.comparison).toBe('notCompared')
  })

  it('年度の外の日付の伝票は、取り込み元の位置を全部返す', () => {
    const source: ImportSource = {
      type: 'text',
      journal: importedJournal([simpleVoucher(1, '2025-01-08', '消耗品費', '現金', 1280), simpleVoucher(2, '2024-12-31', '現金', '売上高', 100), simpleVoucher(3, '2026-01-01', '現金', '売上高', 100)]),
    }

    const result = build(createFiles(), source)

    expect(result.ok).toBe(false)
    expect(stopOf(result, 'datesOutsideYear').lines).toEqual([2, 3])
  })

  it('.tien の会計期間が、年度の1月1日〜12月31日でないと止める', () => {
    const result = build(
      createFiles(),
      tienSource((spec) => (spec.office.months[11][2] = '2025-12-30')),
    )

    expect(result.ok).toBe(false)
    expect(stopKinds(result)).toContain('periodMismatch')
  })

  it('確定済みの年度には取り込まない', () => {
    const result = build(
      createFiles((year) => ({ ...year, status: 'closed', closedAt: IMPORT_AT })),
      textSource(),
    )

    expect(result.ok).toBe(false)
    expect(stopKinds(result)).toEqual(['closedYear'])
  })

})

// 摘要の先頭が式の記号でも、データの取り込みでは止めない（要件定義.md 4章「確定と間違い」）
describe('摘要の先頭の記号', () => {
  it('.tien の摘要の先頭が「=」の伝票は、止めずに、摘要を変えず、帳簿に入った伝票として入る', () => {
    // 7番目の仕訳（外注工賃 30,000 / 現金）の摘要を「=SUM(A1)」にする
    const result = succeeded(
      build(
        createFiles(),
        tienSource((spec) => (spec.entries[6] = { ...spec.entries[6], text: '=SUM(A1)' })),
      ),
    )

    const withFormula = result.year.vouchers.filter((voucher) => voucher.lines.some((line) => line.text === '=SUM(A1)'))
    expect(withFormula.map((voucher) => [voucher.kind, voucher.origin, voucher.draft])).toEqual([['import', { source: 'ringo', line: 7 }, false]])
    expect(result.report.stops).toEqual([])
    expect(result.report.comparison).toBe('matched')
  })

  it('書き出しテキストの、先頭がどの式の記号の摘要も、先頭が記号でない摘要も、そのまま入る', () => {
    const texts = ['=SUM(A1)', '+1', '-返金', '＝架空', '＋架空', '－架空', '−架空', '@メモ', 'A=B']
    const source: ImportSource = {
      type: 'text',
      journal: importedJournal(texts.map((text, index) => importedVoucher('2025-01-08', [importedLine(index + 1, importedEntry('消耗品費', 100), importedEntry('現金', 100), text)]))),
    }

    const result = succeeded(build(createFiles(), source))

    expect(result.year.vouchers.map((voucher) => [voucher.lines[0].text, voucher.draft])).toEqual(texts.map((text) => [text, false]))
    expect(result.report.stops).toEqual([])
  })
})

describe('帳簿に無い勘定科目', () => {
  // 見本の .tien（使う人が足した勘定科目がある）。摘要は、ふつうの文字にする
  const sample = (): TienSpec => {
    const spec = createTienSpec()
    spec.entries[6] = { ...spec.entries[6], text: '外注' }
    spec.entries[8] = { ...spec.entries[8], text: '講習' }
    return spec
  }

  it('表の行は、仕訳・開始残高で使う名前のあとに、.tien で作る候補の勘定科目が並ぶ。帳簿に同じ名前のあるものは出ない', () => {
    const source = tienSource(() => {}, sample)

    const rows = importNameRowsOf(source, createFiles().year)

    expect(rows.map((row) => [row.name, row.initial.type])).toEqual([
      ['外注工賃', 'existing'],
      ['ネット銀行', 'create'],
      ['研修費', 'create'],
      ['休止口座', 'create'],
      ['暗号資産', 'create'],
      ['店主積立', 'undecided'],
      ['調整勘定', 'undecided'],
    ])
  })

  it('決まっていない名前があると、その名前を全部返して止める', () => {
    const result = build(createFiles(), tienSource(() => {}, sample))

    expect(result.ok).toBe(false)
    expect(result.report.stops.filter((stop) => stop.kind === 'undecidedAccount').map((stop) => stop.name)).toEqual(['店主積立', '調整勘定'])
    expect(result.report.assets).toBeNull()
  })

  it('帳簿に無い勘定科目を指す当て先は、決まっていないものとして止める', () => {
    const files = createFiles()

    const result = build(files, tienSource(() => {}, sample), {
      店主積立: { type: 'existing', accountId: 'k_zzzzzzzzzzzz' },
      調整勘定: { type: 'existing', accountId: accountIdOf(files.year, '雑費') },
    })

    expect(result.report.stops.filter((stop) => stop.kind === 'undecidedAccount').map((stop) => stop.name)).toEqual(['店主積立'])
  })

  it('全部決めると、新しく作る勘定科目が office.json と年度の両方に、.tien と同じ区分・KANA で入る', () => {
    const files = createFiles()

    const result = succeeded(
      build(files, tienSource(() => {}, sample), {
        店主積立: { type: 'existing', accountId: accountIdOf(files.year, '元入金') },
        調整勘定: { type: 'existing', accountId: accountIdOf(files.year, '雑費') },
      }),
    )

    const netBank = accountByName(result.year, 'ネット銀行')
    expect([netBank.category, netBank.kana, netBank.opening, netBank.formLine]).toEqual(['cash', 'NETBANK', 20000, null])
    const training = accountByName(result.year, '研修費')
    expect([training.category, training.kana, training.formLine]).toEqual(['sga', 'KENSYUU', 'blank'])
    expect(result.office.accounts.find((account) => account.name === 'ネット銀行')?.id).toBe(netBank.id)
    // 表の当て先（外注工賃 → 外注費）には、勘定科目を作らない
    expect(result.year.accounts.some((account) => account.name === '外注工賃')).toBe(false)
    const outsourcing = accountIdOf(result.year, '外注費')
    expect(result.year.vouchers.some((voucher) => hasEntry(voucher, outsourcing, 30000))).toBe(true)
    expect(parseOfficeFile(serializeOfficeFile(result.office)).ok).toBe(true)
    expect(serializeYearFile(commit(files, result.year)).ok).toBe(true)
  })

  // 名前の先頭の記号は、摘要と同じ決まり（要件定義.md 5.8）。手で入れるときに断ることは tests/ledger-account-edit.test.ts で見る
  it('先頭が式の記号の名前でも、勘定科目と補助科目を作って取り込み、保存の検査を通る', () => {
    const files = createFiles()
    const source: ImportSource = {
      type: 'text',
      journal: importedJournal([
        simpleVoucher(1, '2025-01-08', '=架空費', '現金', 100),
        importedVoucher('2025-01-15', [importedLine(2, importedEntry('普通預金', 500, '-予備'), importedEntry('売上高', 500))]),
      ]),
    }

    const result = succeeded(build(files, source, { '=架空費': { type: 'create', category: 'sga', kana: '', formLine: 'blank' } }))

    const created = accountByName(result.year, '=架空費')
    expect(result.office.accounts.find((account) => account.id === created.id)?.name).toBe('=架空費')
    const deposit = accountByName(result.year, '普通預金')
    expect(deposit.subAccounts.map((sub) => sub.name)).toEqual(['-予備'])
    expect(result.office.accounts.find((account) => account.id === deposit.id)?.subAccounts.map((sub) => sub.name)).toEqual(['-予備'])
    expect(result.year.vouchers[1].lines[0].debit?.subAccountId).toBe(deposit.subAccounts[0].id)
    expect(parseOfficeFile(serializeOfficeFile(result.office)).ok).toBe(true)
    expect(serializeYearFile(commit(files, result.year)).ok).toBe(true)
  })

  it('取り込みで作る名前でも、名前の決まり（長さ）に合わない勘定科目は、理由を返して止める', () => {
    const name = 'あ'.repeat(31)
    const source: ImportSource = { type: 'text', journal: importedJournal([simpleVoucher(1, '2025-01-08', name, '現金', 100)]) }

    const result = build(createFiles(), source, { [name]: { type: 'create', category: 'sga', kana: '', formLine: 'blank' } })

    expect(result.ok).toBe(false)
    expect(result.report.stops).toEqual([{ kind: 'accountRejected', name, reason: 'nameTooLong' }])
  })

  it('当て先に無い補助科目は作り、ある補助科目はそのまま使う', () => {
    const files = createFiles((year) => ({
      ...year,
      accounts: year.accounts.map((account) => (account.name === '普通預金' ? { ...account, subAccounts: [{ id: 's_banka0000001', name: 'A銀行', kana: 'AGINKOU', visible: true, opening: 0 }] } : account)),
    }))
    const source: ImportSource = {
      type: 'text',
      journal: importedJournal([
        importedVoucher('2025-01-15', [importedLine(1, importedEntry('普通預金', 220000, 'A銀行'), importedEntry('売上高', 220000))]),
        importedVoucher('2025-02-10', [importedLine(2, importedEntry('通信費', 500), importedEntry('普通預金', 500, 'C銀行'))]),
      ]),
    }

    const result = succeeded(build(files, source))

    const deposit = accountByName(result.year, '普通預金')
    expect(deposit.subAccounts.map((sub) => sub.name)).toEqual(['A銀行', 'C銀行'])
    expect(deposit.subAccounts[0].id).toBe('s_banka0000001')
    expect(result.office.accounts.find((account) => account.id === deposit.id)?.subAccounts.map((sub) => sub.name)).toEqual(['C銀行'])
    expect(result.year.vouchers[1].lines[0].credit?.subAccountId).toBe(deposit.subAccounts[1].id)
  })

  it('補助科目を付けられない勘定科目（元入金）に当てた名前の補助科目は、理由を返して止める', () => {
    const files = createFiles()
    const source: ImportSource = {
      type: 'text',
      journal: importedJournal([importedVoucher('2025-01-15', [importedLine(1, importedEntry('現金', 100), importedEntry('架空積立', 100, '第1口'))])]),
    }

    const result = build(files, source, { 架空積立: { type: 'existing', accountId: accountIdOf(files.year, '元入金') } })

    expect(result.report.stops).toEqual([{ kind: 'subAccountRejected', accountName: '架空積立', name: '第1口', reason: 'subAccountNotAllowed' }])
  })
})

// .tien の補助科目: 「使用する」のものと、仕訳・開始残高のあるものを作る。名前が空のものは作らない（要件定義.md 7章）
describe('.tien の、使っていない補助科目', () => {
  const unusedSub = (code: number, name: string, kana: string, isActive = true): TienSubAccountSpec => ({ code, name, kana, isActive, openings: [] })

  it('帳簿に同じ名前のある勘定科目の下に、「使用する」の補助科目を、開始残高0円・.tien の KANA で、office.json と年度の両方に作る', () => {
    const result = succeeded(build(createFiles(), tienSource((spec) => findTienAccount(spec, TIEN_CODE.deposit).subAccounts.push(unusedSub(3, 'C銀行', 'CGINKOU')))))

    const deposit = accountByName(result.year, '普通預金')
    expect(deposit.subAccounts.map((sub) => [sub.name, sub.kana, sub.opening])).toEqual([
      ['A銀行', 'AGINKOU', 300000],
      ['B銀行', 'BGINKOU', 100000],
      ['C銀行', 'CGINKOU', 0],
    ])
    const officeDeposit = result.office.accounts.find((account) => account.id === deposit.id)
    expect(officeDeposit?.subAccounts.map((sub) => [sub.id, sub.name])).toEqual(deposit.subAccounts.map((sub) => [sub.id, sub.name]))
    expect(result.report.counts.subAccounts).toBe(3)
    expect(result.report.subAccounts).toEqual({ added: 3, skipped: 0 })
    expect(parseOfficeFile(serializeOfficeFile(result.office)).ok).toBe(true)
  })

  it('「使用する」でないものと、名前が空のものは、使っていなければ作らず、件数にも入れない', () => {
    const result = succeeded(
      build(
        createFiles(),
        tienSource((spec) => findTienAccount(spec, TIEN_CODE.deposit).subAccounts.push(unusedSub(3, 'D銀行', 'DGINKOU', false), unusedSub(4, '', ''))),
      ),
    )

    expect(accountByName(result.year, '普通預金').subAccounts.map((sub) => sub.name)).toEqual(['A銀行', 'B銀行'])
    expect(result.report.counts.subAccounts).toBe(2)
    expect(result.report.subAccounts).toEqual({ added: 2, skipped: 0 })
  })

  // 見本の .tien（使う人が足した勘定科目がある）。摘要は、ふつうの文字にする
  const sample = (): TienSpec => {
    const spec = createTienSpec()
    spec.entries[6] = { ...spec.entries[6], text: '外注' }
    spec.entries[8] = { ...spec.entries[8], text: '講習' }
    findTienAccount(spec, TIEN_CODE.netBank).subAccounts.push(unusedSub(1, '第1口', 'DAI1'))
    findTienAccount(spec, TIEN_CODE.adjustment).subAccounts.push(unusedSub(1, '第2口', 'DAI2'))
    // 「使用する」でなく、仕訳も開始残高も無い勘定科目（取り込みで作らない）
    findTienAccount(spec, TIEN_CODE.unused).subAccounts.push(unusedSub(1, '第3口', 'DAI3'))
    return spec
  }

  it('取り込みで作る勘定科目の下には作り、今ある別の名前の勘定科目に当てた名前と、取り込みで作らない勘定科目の下には作らない', () => {
    const files = createFiles()

    const result = succeeded(
      build(files, tienSource(() => {}, sample), {
        店主積立: { type: 'existing', accountId: accountIdOf(files.year, '元入金') },
        調整勘定: { type: 'existing', accountId: accountIdOf(files.year, '雑費') },
      }),
    )

    const netBank = accountByName(result.year, 'ネット銀行')
    expect(netBank.subAccounts.map((sub) => [sub.name, sub.kana, sub.opening])).toEqual([['第1口', 'DAI1', 0]])
    expect(result.office.accounts.find((account) => account.id === netBank.id)?.subAccounts.map((sub) => sub.name)).toEqual(['第1口'])
    expect(accountByName(result.year, '雑費').subAccounts).toEqual([])
    const subNames = result.year.accounts.flatMap((account) => account.subAccounts.map((sub) => sub.name))
    expect(subNames).not.toContain('第2口')
    expect(subNames).not.toContain('第3口')
  })

  it('件数は作る対象の数で、取り込みで作る勘定科目を、今ある勘定科目に当て直すと、その下の分が減る', () => {
    const files = createFiles()
    const decided = {
      店主積立: { type: 'existing', accountId: accountIdOf(files.year, '元入金') },
      調整勘定: { type: 'existing', accountId: accountIdOf(files.year, '雑費') },
    } as const

    const created = succeeded(build(files, tienSource(() => {}, sample), decided))
    // 件数だけを見る（ネット銀行の開始残高も普通預金に入るので、取り込めるかは見ない）
    const mapped = build(files, tienSource(() => {}, sample), { ...decided, ネット銀行: { type: 'existing', accountId: accountIdOf(files.year, '普通預金') } })

    // 使っている補助科目（A銀行・B銀行）と、ネット銀行の「第1口」
    expect(created.report.counts.subAccounts).toBe(3)
    expect(created.report.subAccounts).toEqual({ added: 3, skipped: 0 })
    expect(mapped.report.counts.subAccounts).toBe(2)
  })

  it('名前の決まり（同じ名前・長さ）に合わない使っていない補助科目は、止めずに作らず、作らない数に入れる', () => {
    const files = createFiles((year) => ({
      ...year,
      accounts: year.accounts.map((account) => (account.name === '普通預金' ? { ...account, subAccounts: [{ id: 's_bankz0000001', name: 'Z銀行', kana: 'ZGINKOU', visible: true, opening: 0 }] } : account)),
    }))
    const longName = 'あ'.repeat(31)

    const result = succeeded(
      build(
        files,
        tienSource((spec) => findTienAccount(spec, TIEN_CODE.deposit).subAccounts.push(unusedSub(3, 'Z銀行', 'ZGINKOU'), unusedSub(4, longName, ''), unusedSub(5, 'C銀行', 'CGINKOU'))),
      ),
    )

    const deposit = accountByName(result.year, '普通預金')
    expect(deposit.subAccounts.map((sub) => sub.name)).toEqual(['Z銀行', 'A銀行', 'B銀行', 'C銀行'])
    expect(deposit.subAccounts[0].id).toBe('s_bankz0000001')
    expect(result.report.stops).toEqual([])
    expect(result.report.counts.subAccounts).toBe(5)
    expect(result.report.subAccounts).toEqual({ added: 3, skipped: 2 })
  })

  it('補助科目を付けられない勘定科目（元入金）の下の、使っていない補助科目は、止めずに作らず、作らない数に入れる', () => {
    const result = succeeded(build(createFiles(), tienSource((spec) => findTienAccount(spec, TIEN_CODE.capital).subAccounts.push(unusedSub(1, '第1口', 'DAI1')))))

    expect(accountByName(result.year, '元入金').subAccounts).toEqual([])
    expect(result.report.counts.subAccounts).toBe(3)
    expect(result.report.subAccounts).toEqual({ added: 2, skipped: 1 })
  })
})

describe('開始残高', () => {
  const openingsOf = (year: Pick<YearFile, 'accounts'>): Record<string, number> => Object.fromEntries(year.accounts.filter((account) => account.opening !== 0).map((account) => [account.name, account.opening]))

  it('全部0円の年度へ .tien を取り込むと、開始残高が .tien の値になり、補助科目にも入る', () => {
    const result = succeeded(build(createFiles(), tienSource()))

    expect(openingsOf(result.year)).toEqual({ 現金: 50000, 普通預金: 400000, 工具器具備品: 180000, 元入金: 630000 })
    expect(accountByName(result.year, '普通預金').subAccounts.map((sub) => [sub.name, sub.opening])).toEqual([
      ['A銀行', 300000],
      ['B銀行', 100000],
    ])
  })

  it('年度の開始残高が0円でなく、取り込む値と違うときは、差を返して止め、上書きしない', () => {
    const files = createFiles((year) => ({ ...year, accounts: year.accounts.map((account) => (account.name === '現金' || account.name === '元入金' ? { ...account, opening: 10000 } : account)) }))

    const result = build(files, tienSource())

    expect(result.ok).toBe(false)
    const diffs = stopOf(result, 'openingMismatch').diffs
    expect(diffs).toContainEqual({ accountName: '現金', subAccountName: null, current: 10000, imported: 50000 })
    expect(diffs).toContainEqual({ accountName: '普通預金', subAccountName: 'A銀行', current: 0, imported: 300000 })
  })

  it('開始残高を前の年に合わせる年度（mode が manual でない）には、開始残高を入れずに止める', () => {
    const files = createFiles((year) => ({ ...year, opening: { ...year.opening, mode: 'followPrevious' } }))

    const result = build(files, tienSource())

    expect(result.ok).toBe(false)
    expect(stopKinds(result)).toEqual(['openingFollowsPreviousYear'])
  })

  it('開始残高を前の年に合わせる年度でも、年度の開始残高が取り込む値と全部同じなら、止めずに取り込む', () => {
    const opening: Record<string, number> = { 現金: 50000, 普通預金: 400000, 工具器具備品: 180000, 元入金: 630000 }
    const files = createFiles((year) => ({
      ...year,
      opening: { ...year.opening, mode: 'followPrevious' },
      accounts: year.accounts.map((account) => {
        const withOpening = { ...account, opening: opening[account.name] ?? 0 }
        if (account.name !== '普通預金') return withOpening
        return {
          ...withOpening,
          subAccounts: [
            { id: 's_banka0000001', name: 'A銀行', kana: 'AGINKOU', visible: true, opening: 300000 },
            { id: 's_bankb0000001', name: 'B銀行', kana: 'BGINKOU', visible: true, opening: 100000 },
          ],
        }
      }),
    }))

    const result = succeeded(build(files, tienSource()))

    expect(openingsOf(result.year)).toEqual(opening)
    expect(result.year.opening.mode).toBe('followPrevious')
  })

  it('書き出しテキストでは、開始残高に触れない', () => {
    const files = createFiles((year) => ({ ...year, accounts: year.accounts.map((account) => (account.name === '現金' || account.name === '元入金' ? { ...account, opening: 10000 } : account)) }))

    const result = succeeded(build(files, textSource()))

    expect(openingsOf(result.year)).toEqual({ 現金: 10000, 元入金: 10000 })
  })
})

describe('資産と減価償却', () => {
  it('登録する資産は資産管理台帳に入り、減価償却はアプリの伝票1つだけで、.tien の同じ仕訳は入らない', () => {
    const result = succeeded(build(createFiles(), tienSource()))

    const depreciation = accountIdOf(result.year, '減価償却費')
    expect(result.year.assets.map((asset) => asset.name)).toEqual(['ノートパソコン'])
    expect(result.year.vouchers.filter((voucher) => voucher.kind === 'depreciation')).toHaveLength(1)
    expect(result.year.vouchers.filter((voucher) => voucher.kind === 'import' && hasEntry(voucher, depreciation, 51000))).toEqual([])
    expect(result.report.assets).toEqual({ notRegistered: [], isAllMatched: true })
  })

  it('資産のある年度に、資産を登録する取り込みは止める（伝票ができない取り込みを2回しても、資産が2つにならない）', () => {
    const files = createFiles()
    const source = tienSource(() => {}, assetOnlyTienSpec)
    const first = succeeded(build(files, source))
    expect(first.year.vouchers).toEqual([])
    expect(first.year.assets.map((asset) => asset.name)).toEqual(['ノートパソコン'])

    const second = build({ office: first.office, year: commit(files, first.year) }, source)

    expect(second.ok).toBe(false)
    expect(stopKinds(second)).toEqual(['yearHasAssets'])
  })

  it('登録しない資産は理由を返し、.tien の仕訳のまま入る。取り込みは止めない', () => {
    const result = succeeded(
      build(
        createFiles(),
        tienSource((spec) => (spec.assets[0].method = '定率法')),
      ),
    )

    const depreciation = accountIdOf(result.year, '減価償却費')
    expect(result.year.assets).toEqual([])
    expect(result.year.vouchers.filter((voucher) => voucher.kind === 'depreciation')).toEqual([])
    expect(result.year.vouchers.filter((voucher) => voucher.kind === 'import' && hasEntry(voucher, depreciation, 51000))).toHaveLength(1)
    expect(result.report.assets?.notRegistered.map((asset) => [asset.source.name, asset.reason])).toEqual([['ノートパソコン', 'notStraightLine']])
    expect(result.report.assets?.isAllMatched).toBe(false)
  })

  it('決算整理の仕訳は12月31日の決算整理の伝票になり、伝票は日付の順に並ぶ', () => {
    const result = succeeded(build(createFiles(), tienSource()))

    const closing = result.year.vouchers.filter((voucher) => voucher.kind === 'import' && voucher.closing)
    expect(closing.map((voucher) => voucher.date)).toEqual(['2025-12-31'])
    const dates = result.year.vouchers.filter((voucher) => voucher.kind === 'import').map((voucher) => voucher.date)
    expect(dates).toEqual([...dates].sort())
  })
})

describe('摘要', () => {
  it('.tien で「使用する」の摘要だけを足し、帳簿に同じ文字があるものは足さずに数える', () => {
    const files = createFiles()
    const withExisting: LedgerFiles = { ...files, office: { ...files.office, descriptions: [{ id: 't_aaaaaaaaaaa1', text: '家賃', kana: 'YATIN' }] } }

    const result = succeeded(build(withExisting, tienSource()))

    expect(result.office.descriptions.map((item) => [item.text, item.kana])).toEqual([
      ['家賃', 'YATIN'],
      ['1月分', '1GATSU'],
      ['文房具', 'BUNBOUGU'],
    ])
    expect(result.report.descriptions).toEqual({ added: 2, skipped: 1 })
    expect(result.report.counts.descriptions).toBe(3)
  })

  it('.tien の事業部とブックマークは、帳簿に入れない', () => {
    const files = createFiles()

    const result = succeeded(build(files, tienSource()))

    expect(result.office.bookmarks).toBe(files.office.bookmarks)
    expect(Object.keys(result.office).sort()).toEqual(Object.keys(files.office).sort())
  })
})

describe('試算表を、元の帳簿と比べる', () => {
  it('.tien を取り込んだあとの試算表は、資産の仕訳をアプリの伝票に置き換えても、元の帳簿と一致する', () => {
    const result = succeeded(build(createFiles(), tienSource()))

    expect(result.report.comparison).toBe('matched')
  })

  // 読み取ったファイルの仕訳は、sourceLine が重ならない（core/io/ringoTien.ts・ringoText.ts）ので、取り込んだあとの試算表は元の帳簿と違わない。
  // ここでは、資産の減価償却の仕訳（10番目）と同じ sourceLine の架空の仕訳を足す。資産の仕訳を外すときに、架空の仕訳も一緒に外れ、元の側にだけ残る
  it('取り込んだあとの試算表が元の帳簿と違うときは、trialBalanceMismatch と差の表を返して止め、ファイルを返さない', () => {
    const source = tienSource()
    if (source.type !== 'tien') throw new Error('.tien でない')
    const depreciation = source.book.journal.vouchers.find((voucher) => voucher.lines.some((line) => line.debit?.accountName === '減価償却費' && line.debit.amount === 51000))
    if (depreciation === undefined) throw new Error('減価償却の仕訳が無い')
    const extra = importedVoucher('2025-06-01', [importedLine(depreciation.sourceLine, importedEntry('通信費', 5000), importedEntry('現金', 5000), '電話')])
    const mismatched: ImportSource = { type: 'tien', book: { ...source.book, journal: { ...source.book.journal, vouchers: [...source.book.journal.vouchers, extra] } } }
    const files = createFiles()

    const result = build(files, mismatched)

    expect(result.ok).toBe(false)
    expect(stopKinds(result)).toEqual(['trialBalanceMismatch'])
    expect(result.report.comparison).toBe('mismatched')
    // 現金の終了残高（取り込んだあと）: 50,000 − 1,280 − 30,000 − 12,000
    const cashEnding = 50000 - 1280 - 30000 - 12000
    expect(stopOf(result, 'trialBalanceMismatch').diffs).toEqual([
      { accountId: accountIdOf(files.year, '現金'), accountName: '現金', source: cashEnding - 5000, imported: cashEnding, difference: 5000 },
      { accountId: accountIdOf(files.year, '通信費'), accountName: '通信費', source: 8000 + 5000, imported: 8000, difference: -5000 },
    ])
  })

  it('一致しない勘定科目は、名前・元の帳簿の金額・取り込んだあとの金額・差額を返す（開始残高のある取り込み元では終了残高）', () => {
    // 取り込む仕訳に、通信費 8,000 / 現金 を足す。年度には入れない
    const source = tienSource((spec) => spec.entries.push({ date: '2025-06-01', no: 9, kind: 1, debit: tienSide(TIEN_CODE.communication, 8000), credit: tienSide(TIEN_CODE.cash, 8000), text: '電話' }))
    if (source.type !== 'tien') throw new Error('.tien でない')
    const files = createFiles()
    const imported = succeeded(build(files, tienSource()))
    const year = commit(files, imported.year)

    const comparison = compareImportedTrialBalance(source.book.journal, year, resolveByName(year, source.book.journal, { 外注工賃: '外注費' }))

    expect(comparison.isMatched).toBe(false)
    const cashEnding = accountByName(year, '現金').opening - 1280 - 30000 - 12000
    expect(importBalanceDiffs(comparison, year.accounts)).toEqual([
      { accountId: accountIdOf(year, '現金'), accountName: '現金', source: cashEnding - 8000, imported: cashEnding, difference: 8000 },
      { accountId: accountIdOf(year, '通信費'), accountName: '通信費', source: 16000, imported: 8000, difference: -8000 },
    ])
  })

  it('開始残高の無い取り込み元では、借方と貸方の差（勘定科目の貸借の側をプラス）で返す', () => {
    const files = createFiles()
    const year = commit(files, succeeded(build(files, textSource())).year)
    const journal = importedJournal([simpleVoucher(1, '2025-01-08', '消耗品費', '現金', 1280), simpleVoucher(2, '2025-01-15', '現金', '売上高', 220000), simpleVoucher(3, '2025-02-10', '通信費', '現金', 9000)])

    const diffs = importBalanceDiffs(compareImportedTrialBalance(journal, year, resolveByName(year, journal)), year.accounts)

    expect(diffs).toEqual([
      { accountId: accountIdOf(year, '現金'), accountName: '現金', source: 220000 - 1280 - 9000, imported: 220000 - 1280 - 8000, difference: 1000 },
      { accountId: accountIdOf(year, '通信費'), accountName: '通信費', source: 9000, imported: 8000, difference: -1000 },
    ])
  })
})

// ほかの会計ソフトの仕訳の CSV（旧#60）。読み取りは core/io/journalCsv.ts が受け持ち、ここでは読み取った仕訳を 旧#59 と同じ仕組みに通す。
// format は、弥生会計の形で読んだとき yayoi、マネーフォワードの形で読んだとき moneyforward、列を選んで読んだとき csv。origin.source にそのまま入る
describe('ほかの会計ソフトの仕訳の CSV を取り込む', () => {
  type CsvFormat = Extract<ImportSource, { type: 'csv' }>['format']
  const FORMATS: CsvFormat[] = ['yayoi', 'moneyforward', 'csv']

  // 見出しの行が1行目にあるとして、伝票が2行目・4行目（行が2つ）から始まる CSV を読んだ結果
  function csvSource(format: CsvFormat, vouchers = [
    simpleVoucher(2, '2025-01-08', '消耗品費', '現金', 1280),
    importedVoucher('2025-02-10', [importedLine(4, importedEntry('地代家賃', 70000), null, '家賃'), importedLine(5, null, importedEntry('普通預金', 70000))]),
  ]): ImportSource {
    return { type: 'csv', format, journal: importedJournal(vouchers) }
  }

  it.each(FORMATS)('%s: 伝票の origin は、source が読んだ形、line が伝票の1行目のファイルの行番号になる', (format) => {
    const result = succeeded(build(createFiles(), csvSource(format)))

    expect(result.year.vouchers.map((voucher) => [voucher.kind, voucher.origin, voucher.draft])).toEqual([
      ['import', { source: format, line: 2 }, false],
      ['import', { source: format, line: 4 }, false],
    ])
    expect(result.report.counts).toEqual({ vouchers: 2, skippedVouchers: { nonPositiveNo: 0, zeroAmounts: 0 }, movedClosings: 0, accounts: 4, subAccounts: 0, descriptions: null, openings: null, assets: null })
  })

  it('元の日付が12月31日でない決算整理の仕訳は、12月31日の伝票にして、件数を数える', () => {
    const vouchers = [simpleVoucher(2, '2025-12-30', '消耗品費', '現金', 1280), simpleVoucher(3, '2025-12-31', '消耗品費', '現金', 100), simpleVoucher(4, '2025-06-30', '消耗品費', '現金', 200)]
    vouchers[0].closing = true
    vouchers[1].closing = true

    const result = succeeded(build(createFiles(), { type: 'csv', format: 'csv', journal: importedJournal(vouchers) }))

    expect(result.report.counts.movedClosings).toBe(1)
    expect(result.year.vouchers.filter((voucher) => voucher.closing).map((voucher) => voucher.date)).toEqual(['2025-12-31', '2025-12-31'])
  })

  it('読み取りで伝票にしなかった仕訳は、取り込む件数に入れず、理由ごとに数える', () => {
    const journal = importedJournal([simpleVoucher(2, '2025-01-08', '消耗品費', '現金', 1280)])
    const skipped = [
      { sourceLine: 3, reason: 'zeroAmounts' as const },
      { sourceLine: 4, reason: 'nonPositiveNo' as const },
      { sourceLine: 5, reason: 'zeroAmounts' as const },
    ]

    const result = succeeded(build(createFiles(), { type: 'csv', format: 'csv', journal: { ...journal, skipped } }))

    expect(result.report.counts).toMatchObject({ vouchers: 1, skippedVouchers: { nonPositiveNo: 1, zeroAmounts: 2 } })
    expect(result.year.vouchers).toHaveLength(1)
  })

  it.each(FORMATS)('%s: 置き換える所の番号付けを通した年度は、保存して読み直す検査を通り、origin が残る', (format) => {
    const files = createFiles()

    const committed = commit(files, succeeded(build(files, csvSource(format))).year)
    const serialized = serializeYearFile(committed)
    if (!serialized.ok) throw new Error(`保存できない: ${JSON.stringify(serialized.issues)}`)
    const parsed = parseYearFile(serialized.value)

    if (!parsed.ok) throw new Error(`読み直せない: ${JSON.stringify(parsed.issues)}`)
    expect(parsed.value.vouchers.map((voucher) => [voucher.no, voucher.origin])).toEqual([
      [1, { source: format, line: 2 }],
      [2, { source: format, line: 4 }],
    ])
  })

  it('帳簿に無い勘定科目は「帳簿に無い勘定科目」の表に出て、決めるまで undecidedAccount で止まる。決めると取り込める', () => {
    const files = createFiles()
    const source = csvSource('csv', [simpleVoucher(2, '2025-01-08', '架空研修費', '現金', 5000)])

    expect(importNameRowsOf(source, files.year).map((row) => row.name)).toEqual(['架空研修費'])
    const stopped = build(files, source)
    expect(stopped.ok).toBe(false)
    expect(stopOf(stopped, 'undecidedAccount').name).toBe('架空研修費')

    const result = succeeded(build(files, source, { 架空研修費: { type: 'existing', accountId: accountIdOf(files.year, '雑費') } }))
    expect(hasEntry(result.year.vouchers[0], accountIdOf(files.year, '雑費'), 5000)).toBe(true)
  })

  it('年度の外の日付の伝票は、ファイルの行番号を全部返して止める', () => {
    const source = csvSource('yayoi', [simpleVoucher(1, '2025-01-08', '消耗品費', '現金', 1280), simpleVoucher(2, '2024-12-31', '現金', '売上高', 100), simpleVoucher(4, '2026-01-01', '現金', '売上高', 100)])

    const result = build(createFiles(), source)

    expect(result.ok).toBe(false)
    expect(stopOf(result, 'datesOutsideYear').lines).toEqual([2, 4])
  })

  it('確定済みの年度には取り込まない', () => {
    const result = build(createFiles((year) => ({ ...year, status: 'closed', closedAt: IMPORT_AT })), csvSource('moneyforward'))

    expect(result.ok).toBe(false)
    expect(stopKinds(result)).toEqual(['closedYear'])
  })

  it('摘要・勘定科目・補助科目の名前の先頭が式の記号でも、止めずに、そのままの名前で作って入れる', () => {
    const files = createFiles()
    const source = csvSource('csv', [importedVoucher('2025-01-08', [importedLine(2, importedEntry('=架空科目', 300, '+架空補助'), importedEntry('現金', 300), '=SUM(A1)')])])

    const result = succeeded(build(files, source, { '=架空科目': { type: 'create', category: 'sga', kana: '', formLine: 'blank' } }))

    const [voucher] = result.year.vouchers
    expect([voucher.lines[0].text, voucher.lines[0].debit?.accountName, voucher.lines[0].debit?.subAccountName, voucher.draft]).toEqual(['=SUM(A1)', '=架空科目', '+架空補助', false])
    expect(result.report.stops).toEqual([])
  })

  it('CSV では、開始残高・資産・摘要の登録に触れない', () => {
    const files = createFiles()

    const result = succeeded(build(files, csvSource('yayoi')))

    expect(result.year.accounts.map((account) => account.opening)).toEqual(files.year.accounts.map((account) => account.opening))
    expect(result.year.assets).toEqual([])
    expect(result.office.descriptions).toEqual(files.office.descriptions)
    expect([result.report.assets, result.report.descriptions]).toEqual([null, null])
  })
})
