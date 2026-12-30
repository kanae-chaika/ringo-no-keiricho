import { describe, expect, it } from 'vitest'
import { answerOpeningRebuild, carryOverYear, closeYear, decideOpeningFollow, fixOpening, isOpeningRebuildConfirmationNeeded, reopenYear } from '@core/closing'
import { commitYearChange } from '@core/ledger'
import type { LedgerFiles } from '@core/ledger'
import type { CardUse, Voucher, YearAccount, YearFile } from '@core/model'
import { ACCOUNT, BOOK_CARD_ID, SUB_ACCOUNT, createSampleOffice, createSampleYear } from './fixtures/sampleBook'
import { createDraftVoucher } from './fixtures/ledgerBook'
import { createClosingYear, createLossYear } from './fixtures/closingBook'
import { noCards, NO_CARD_CARRY, enteredYear } from './fixtures/cardCarry'

// order「7. 確定と確定の解除」、要件定義.md 6章、保存形式.md 4.1。

const CLOSED_AT = '2025-03-10T15:00:00+09:00'

// 按分一括に登録の無い帳簿の確定（按分の伝票は tests/closing-allocation.test.ts で確かめる）
function closeWithoutAllocations(year: YearFile) {
  return closeYear(year, {
    closedAt: CLOSED_AT,
    newVoucherId: () => {
      throw new Error('按分の伝票は作らないはず')
    },
  })
}

// 按分一括の登録が無い、黒字の年
function createUnallocatedYear(): YearFile {
  return { ...createClosingYear(), allocations: [] }
}

function nextYearOf(previous: YearFile): YearFile {
  return carryOverYear({ ...noCards(), previous, from: '../2024_架空の事業所.keiricho/2024.json', deviceId: 'd_7k2m9x4c1v6n', now: '2025-01-05T10:00:00+09:00' }).year
}

describe('確定', () => {
  it('入力途中の伝票が残っている年は確定できず、件数とその伝票の id が返る', () => {
    // 見本の帳簿には入力途中の伝票が1件（v_2c8v4n6m1x3k）ある
    const sample = createSampleYear()
    // 入力途中のカードの行（見本の u_5k9m3x7c1v4n）は、下のテストで確かめるので除く
    const year: YearFile = {
      ...sample,
      vouchers: [...sample.vouchers, createDraftVoucher('v_d1a2b3c4d5e6', 20, '2024-07-01', false), createDraftVoucher('v_d2a2b3c4d5e6', 21, null, false)],
      cardUses: sample.cardUses.filter((cardUse) => !cardUse.draft),
    }
    expect(closeWithoutAllocations(year)).toEqual({
      ok: false,
      reason: 'drafts',
      draftVoucherCount: 3,
      draftVoucherIds: ['v_2c8v4n6m1x3k', 'v_d1a2b3c4d5e6', 'v_d2a2b3c4d5e6'],
    })
  })

  // 入力途中のカードの行も、要件定義.md 4章の入力途中の行に当たる（要件定義.md 6章「入力途中の行が残っている年は確定できない」）
  it('入力途中の伝票が無くても、入力途中のカードの行が残っている年は確定できない', () => {
    const year = createUnallocatedYear()
    const draftCardUse: CardUse = {
      id: 'u_d1a2b3c4d5e6',
      cardId: BOOK_CARD_ID,
      subAccountId: null,
      text: '架空の途中',
      payDate: null,
      payDateEdited: false,
      businessPercent: null,
      draft: true,
      date: '2024-07-01',
      accountId: null,
      amount: 500,
    }
    expect(year.vouchers.some((voucher) => voucher.draft)).toBe(false)

    expect(closeWithoutAllocations({ ...year, cardUses: [...year.cardUses, draftCardUse] })).toMatchObject({ ok: false, reason: 'drafts' })
  })

  it('入力途中の伝票が残っていない年は、status が closed になり closedAt に渡した日時が入る', () => {
    const year = createUnallocatedYear()
    expect(closeWithoutAllocations(year)).toEqual({ ok: true, year: { ...createUnallocatedYear(), status: 'closed', closedAt: CLOSED_AT } })
  })
})

describe('確定の解除', () => {
  it('status が open に、closedAt が null に戻る', () => {
    const closed: YearFile = { ...createClosingYear(), status: 'closed', closedAt: CLOSED_AT }
    expect(reopenYear(closed)).toEqual(createClosingYear())
  })

  it('確定してから解除すると、元の年度のデータに戻る', () => {
    const year = createUnallocatedYear()
    const result = closeWithoutAllocations(year)
    if (!result.ok) throw new Error('確定できませんでした')
    // 確定した年度を、開いている帳簿を置き換える所（番号・記帳日・履歴を入れる）に通してから解除する
    const closed = commitYearChange(year, result.year, { at: CLOSED_AT, by: 'd_7k2m9x4c1v6n', cause: 'input', voucherEditUnit: 'voucher', newBatchId: () => 'h_aaaaaaaaaaa1' })
    expect(reopenYear(closed)).toEqual({ ...createUnallocatedYear(), history: closed.history })
  })
})

describe('翌年の opening.mode を fixed にする', () => {
  it('mode だけが fixed になる', () => {
    const next = nextYearOf(createClosingYear())
    expect(next.opening.mode).toBe('followPrevious')
    expect(fixOpening(next)).toEqual({ ...next, opening: { ...next.opening, mode: 'fixed' } })
  })
})

describe('開始残高を作り直すかの確認の要否', () => {
  it('翌年の opening.fromRevision が前の年の revision と同じなら、確認は要らない', () => {
    const previous = createClosingYear()
    expect(isOpeningRebuildConfirmationNeeded(fixOpening(nextYearOf(previous)), previous)).toBe(false)
  })

  it('前の年の revision が進んでいれば、確認が要る', () => {
    const previous = createClosingYear()
    const next = fixOpening(nextYearOf(previous))
    expect(isOpeningRebuildConfirmationNeeded(next, { ...previous, revision: previous.revision + 1 })).toBe(true)
  })

  it('金額ではなく revision で判定する（revision が同じなら、前の年の残高が違っても確認は要らない）', () => {
    const previous = createClosingYear()
    const next = fixOpening(nextYearOf(previous))
    expect(isOpeningRebuildConfirmationNeeded(next, { ...createLossYear(), revision: previous.revision })).toBe(false)
  })
})

describe('翌年の帳簿を開いたときに、開始残高について行うこと', () => {
  // 翌年の2つのファイル（office.json の勘定科目は、その年の帳簿のファイルと同じもの）
  function filesOf(year: YearFile): LedgerFiles {
    const accounts = year.accounts.map(({ opening: _opening, ...account }) => ({ ...account, subAccounts: account.subAccounts.map(({ opening: _subOpening, ...sub }) => sub) }))
    return { office: { ...createSampleOffice(), accounts }, year }
  }

  // 前の年に足す確定した伝票: 普通預金（B銀行）10,000 / 売上高
  function extraSale(): Voucher {
    return {
      id: 'v_e1a2b3c4d5e6',
      no: 30,
      date: '2024-08-01',
      closing: false,
      kind: 'transfer',
      draft: false,
      origin: null,
      lines: [
        {
          debit: { accountId: ACCOUNT.ordinaryDeposit, accountName: '普通預金', subAccountId: SUB_ACCOUNT.bankB, subAccountName: 'B銀行', amount: 10000 },
          credit: { accountId: ACCOUNT.sales, accountName: '売上高', subAccountId: null, subAccountName: null, amount: 10000 },
          text: 'あとから足した売上',
        },
      ],
      createdAt: '2025-02-01T10:00:00+09:00',
      enteredAt: '2025-02-01T10:00:00+09:00',
      businessPercent: null,
      updatedAt: '2025-02-01T10:00:00+09:00',
    }
  }

  // 翌年を作ったあとで、売上を足して保存した前の年（revision が進んでいる）
  function changed(previous: YearFile): YearFile {
    return { ...previous, vouchers: [...previous.vouchers, extraSale()], revision: previous.revision + 1 }
  }

  function closed(year: YearFile): YearFile {
    return { ...year, status: 'closed', closedAt: CLOSED_AT }
  }

  function openingOf(year: YearFile, accountId: string): number {
    const account = year.accounts.find((item) => item.id === accountId)
    if (account === undefined) throw new Error(`科目 ${accountId} がない`)
    return account.opening
  }

  function applied(next: LedgerFiles, previous: YearFile): LedgerFiles {
    const follow = decideOpeningFollow(next, previous, NO_CARD_CARRY)
    if (follow.type !== 'apply') throw new Error(`置き換えにならなかった: ${follow.type}`)
    return { office: follow.office, year: enteredYear(follow.year) }
  }

  it('前の年が未確定で変わっていなければ、何もしない', () => {
    const previous = createClosingYear()
    expect(decideOpeningFollow(filesOf(nextYearOf(previous)), previous, NO_CARD_CARRY)).toEqual({ type: 'none' })
  })

  it('前の年が未確定で変わっていれば、開始残高を前の年の終了残高に合わせ、followPrevious のままにする', () => {
    const original = createClosingYear()
    const next = nextYearOf(original)
    const previous = changed(original)

    const { year } = applied(filesOf(next), previous)

    expect(openingOf(year, ACCOUNT.ordinaryDeposit)).toBe(openingOf(next, ACCOUNT.ordinaryDeposit) + 10000)
    expect(year.opening).toEqual({ ...next.opening, mode: 'followPrevious', fromRevision: previous.revision })
  })

  it('前の年が確定済みなら、合わせてから fixed にする', () => {
    const original = createClosingYear()
    const next = nextYearOf(original)
    const previous = closed(changed(original))

    const { year } = applied(filesOf(next), previous)

    expect(openingOf(year, ACCOUNT.ordinaryDeposit)).toBe(openingOf(next, ACCOUNT.ordinaryDeposit) + 10000)
    expect(year.opening).toEqual({ ...next.opening, mode: 'fixed', fromRevision: previous.revision })
  })

  it('固めたあとは、前の年の revision が同じなら、何もしない', () => {
    const previous = closed(createClosingYear())
    expect(decideOpeningFollow(filesOf(fixOpening(nextYearOf(previous))), previous, NO_CARD_CARRY)).toEqual({ type: 'none' })
  })

  it('固めたあとは、前の年の確定を解除している間（未確定）は、変わっていても何もしない', () => {
    const original = createClosingYear()
    expect(decideOpeningFollow(filesOf(fixOpening(nextYearOf(original))), changed(original), NO_CARD_CARRY)).toEqual({ type: 'none' })
  })

  it('固めたあとで、前の年が確定し直されて残高が違えば、作り直すかを聞く', () => {
    const original = createClosingYear()
    expect(decideOpeningFollow(filesOf(fixOpening(nextYearOf(original))), closed(changed(original)), NO_CARD_CARRY)).toEqual({ type: 'ask' })
  })

  it('固めたあとで、前の年が確定し直されても残高が同じなら、聞かずに、元にした revision だけを新しくする', () => {
    const original = createClosingYear()
    const next = filesOf(fixOpening(nextYearOf(original)))
    const previous = closed({ ...original, revision: original.revision + 2 })

    expect(decideOpeningFollow(next, previous, NO_CARD_CARRY)).toEqual({ type: 'apply', office: next.office, year: { ...next.year, opening: { ...next.year.opening, fromRevision: previous.revision } } })
  })

  it('確定済みの年度と、開始残高を手で入れた年度（manual）は、前の年が変わっていても何もしない', () => {
    const original = createClosingYear()
    const next = nextYearOf(original)
    expect(decideOpeningFollow(filesOf(closed(next)), changed(original), NO_CARD_CARRY)).toEqual({ type: 'none' })
    expect(decideOpeningFollow(filesOf({ ...next, opening: { ...next.opening, mode: 'manual' } }), changed(original), NO_CARD_CARRY)).toEqual({ type: 'none' })
  })

  it('前の年の勘定科目を足せない（別の ID で同じ名前がある）ときは、合わせず、その名前を返す', () => {
    const original = createClosingYear()
    const cash = original.accounts.find((account) => account.id === ACCOUNT.cash)
    if (cash === undefined) throw new Error('現金がない')
    const inPrevious: YearAccount = { ...cash, id: 'k_901', name: '架空の預金', kana: 'KAKUUNOYOKIN', opening: 5000, subAccounts: [] }
    const carried = nextYearOf(original)
    const next: YearFile = { ...carried, accounts: [...carried.accounts, { ...inPrevious, id: 'k_902', opening: 0 }] }
    const previous: YearFile = { ...original, accounts: [...original.accounts, inPrevious], revision: original.revision + 1 }

    expect(decideOpeningFollow(filesOf(next), previous, NO_CARD_CARRY)).toEqual({ type: 'conflict', conflict: { cause: 'accountName', name: '架空の預金' } })
    expect(answerOpeningRebuild(filesOf(fixOpening(next)), closed(previous), 'rebuild', NO_CARD_CARRY)).toEqual({ type: 'conflict', conflict: { cause: 'accountName', name: '架空の預金' } })
  })

  it('「作り直す」と答えると、開始残高を前の年の終了残高に合わせ、fixed のまま、元にした revision を新しくする', () => {
    const original = createClosingYear()
    const next = filesOf(fixOpening(nextYearOf(original)))
    const previous = closed(changed(original))

    const answer = answerOpeningRebuild(next, previous, 'rebuild', NO_CARD_CARRY)

    if (answer.type !== 'apply') throw new Error(`置き換えにならなかった: ${answer.type}`)
    expect(openingOf(enteredYear(answer.year), ACCOUNT.ordinaryDeposit)).toBe(openingOf(next.year, ACCOUNT.ordinaryDeposit) + 10000)
    expect(answer.year.opening).toEqual({ ...next.year.opening, fromRevision: previous.revision })
    // 答えたあとは、もう聞かない
    expect(decideOpeningFollow({ office: answer.office, year: enteredYear(answer.year) }, previous, NO_CARD_CARRY)).toEqual({ type: 'none' })
  })

  it('「そのままにする」と答えると、開始残高は変えず、元にした revision だけを新しくする', () => {
    const original = createClosingYear()
    const next = filesOf(fixOpening(nextYearOf(original)))
    const previous = closed(changed(original))

    const answer = answerOpeningRebuild(next, previous, 'keep', NO_CARD_CARRY)

    expect(answer).toEqual({ type: 'apply', office: next.office, year: { ...next.year, opening: { ...next.year.opening, fromRevision: previous.revision } } })
    if (answer.type !== 'apply') throw new Error('置き換えにならなかった')
    expect(decideOpeningFollow({ office: answer.office, year: enteredYear(answer.year) }, previous, NO_CARD_CARRY)).toEqual({ type: 'none' })
  })
})
