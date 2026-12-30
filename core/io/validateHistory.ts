// 訂正・削除の履歴の検査（保存形式.md 4.7）。
// before・after の中身は、その時点の値のまま残すもの（あとで消された勘定科目を指すこともある）なので、形（キーと型）だけを調べる。
// 伝票の決まり（行数・貸借・確定した伝票の必須の欄・金額の範囲・科目の一覧との照合）はかけない。
import { HISTORY_CAUSES } from '../model'
import type { HistoryAction, HistoryTarget } from '../model'
import type { FieldReader } from './checks'
import { HISTORY_SEQ, VOUCHER_NO } from './ranges'

// target ごとの action（4.7 の表）
const ACTIONS_BY_TARGET: Record<HistoryTarget, readonly HistoryAction[]> = {
  voucher: ['edit', 'delete', 'restore'],
  opening: ['edit'],
  account: ['edit'],
  year: ['close', 'reopen'],
}

const HISTORY_TARGETS = Object.keys(ACTIONS_BY_TARGET) as HistoryTarget[]

// 伝票の行の借方・貸方の欄（4.3 の行の欄と同じキー）
function checkSnapshotEntry(line: FieldReader, side: 'debit' | 'credit'): void {
  const entry = line.objectOrNull(side)
  if (entry === null || entry === undefined) return
  entry.stringOrNull('accountId')
  entry.stringOrNull('accountName')
  entry.stringOrNull('subAccountId')
  entry.stringOrNull('subAccountName')
  entry.integerOrNull('amount')
}

// before・after の中身（4.7 の表の「before・after の中身」）
const SNAPSHOT_CHECKS: Record<Exclude<HistoryTarget, 'year'>, (snapshot: FieldReader) => void> = {
  // 伝票の date・closing・draft・enteredAt・businessPercent・lines
  voucher: (snapshot) => {
    snapshot.dateOrNull('date')
    snapshot.boolean('closing')
    snapshot.boolean('draft')
    snapshot.dateTimeOrNull('enteredAt')
    snapshot.integerOrNull('businessPercent')
    const lines = snapshot.objectArray('lines')
    if (lines === undefined) return
    for (const line of lines) {
      if (line === undefined) continue
      checkSnapshotEntry(line, 'debit')
      checkSnapshotEntry(line, 'credit')
      line.string('text')
    }
  },
  // 名前と開始残高
  opening: (snapshot) => {
    snapshot.string('name')
    snapshot.integer('opening')
  },
  // 名前
  account: (snapshot) => {
    snapshot.string('name')
  },
}

// before・after の形。削除では after が、消した伝票が戻ったときは before が null（4.7）。
// action が壊れているときは、どちらが null かが分からないので、null かオブジェクトかを調べ、オブジェクトなら中身を調べる。
function checkSnapshots(entry: FieldReader, target: Exclude<HistoryTarget, 'year'>, action: HistoryAction | undefined): void {
  for (const key of ['before', 'after'] as const) {
    const isNull = (key === 'before' && action === 'restore') || (key === 'after' && action === 'delete')
    if (action !== undefined && isNull) {
      entry.nullValue(key, `action が ${action} の履歴では null です`)
      continue
    }
    const snapshot = action === undefined ? entry.objectOrNull(key) : entry.object(key)
    if (snapshot !== null && snapshot !== undefined) SNAPSHOT_CHECKS[target](snapshot)
  }
}

// lastVoucherNo は年度のファイルの値。壊れていれば undefined で、伝票番号と比べない。
function validateEntry(entry: FieldReader, expectedSeq: number, lastVoucherNo: number | undefined): void {
  const seq = entry.integer('seq', HISTORY_SEQ)
  if (seq !== undefined && seq !== expectedSeq) entry.addIssue('invalidValue', 'seq', `1からの連番ではありません（${expectedSeq}のはずです）`)
  entry.dateTime('at')
  entry.string('by')
  entry.oneOf('cause', HISTORY_CAUSES)
  entry.stringOrNull('batch')

  const target = entry.oneOf('target', HISTORY_TARGETS)
  if (target === undefined) {
    // target が壊れているときは、組み合わせの決まりをかけられないので、型だけを調べる。
    entry.string('action')
    entry.stringOrNull('id')
    entry.integerOrNull('no', VOUCHER_NO)
    entry.objectOrNull('before')
    entry.objectOrNull('after')
    return
  }
  const action = entry.oneOf('action', ACTIONS_BY_TARGET[target])
  if (target === 'year') {
    // 年度の確定と解除では、id・no・before・after は null
    for (const key of ['id', 'no', 'before', 'after']) entry.nullValue(key, '年度の確定と解除の履歴では null です')
    return
  }
  entry.string('id')
  // 伝票番号は、伝票の履歴だけが持つ
  if (target === 'voucher') {
    const no = entry.integer('no', VOUCHER_NO)
    // 履歴の伝票番号も使った番号なので、lastVoucherNo（最後に使った伝票番号。4.1）を超えない
    if (no !== undefined && lastVoucherNo !== undefined && no > lastVoucherNo) entry.addIssue('outOfRange', 'no', `lastVoucherNo（${lastVoucherNo}）より大きいです`)
  } else entry.nullValue('no', '伝票でない履歴では null です')
  checkSnapshots(entry, target, action)
}

export function validateHistory(root: FieldReader, lastVoucherNo: number | undefined): void {
  const entries = root.objectArray('history')
  if (entries === undefined) return
  entries.forEach((entry, index) => {
    if (entry !== undefined) validateEntry(entry, index + 1, lastVoucherNo)
  })
}
