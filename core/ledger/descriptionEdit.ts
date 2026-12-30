// 摘要を足す・変える・消すときの決まりと、変えたあとの一覧（要件定義.md 4章「確定と間違い」・5.8、保存形式.md 3.2）。
// 摘要は office.json の descriptions だけにある。伝票の摘要は受け取らず、変えない（摘要の文字を変えても、もう入れた伝票の摘要はそのまま）。
// 決まりに合わない変更は、一覧を作らずに理由を返す。渡された値は書き換えない。
import { isKanaInput, leadingFormulaSymbol } from '../input'
import type { Description } from '../model'

export type DescriptionOperation =
  | { type: 'add'; text: string; kana: string }
  | { type: 'setText'; id: string; text: string }
  | { type: 'setKana'; id: string; kana: string }
  | { type: 'delete'; id: string }

export type DescriptionEditRejection =
  | 'emptyText'
  // 摘要の先頭が式の記号（要件定義.md 4章「確定と間違い」）
  | 'leadingFormulaSymbol'
  | 'duplicateText'
  | 'invalidKana'

// 変えたあとの一覧。今の値と同じ値への変更では、渡された一覧をそのまま返す（帳簿を置き換えず、取り消しの1回分にも積まないため）
export type DescriptionEditResult = { ok: true; descriptions: readonly Description[] } | { ok: false; reason: DescriptionEditRejection }

export type DescriptionEditContext = {
  // 足す摘要の ID（既にある ID と重ならないもの）を作る
  newId: () => string
}

function reject(reason: DescriptionEditRejection): DescriptionEditResult {
  return { ok: false, reason }
}

function findDescription(descriptions: readonly Description[], id: string): Description {
  const found = descriptions.find((description) => description.id === id)
  if (found === undefined) throw new Error(`摘要 ${id} が、登録した摘要の一覧にない`)
  return found
}

// 摘要の文字の決まり。usedTexts は、ほかの登録の摘要。文字数の上限は持たない
function textRejection(text: string, usedTexts: readonly string[]): DescriptionEditRejection | null {
  if (text.trim() === '') return 'emptyText'
  // CSV を Excel で開いたときに式として読まれないよう、先頭の式の記号を止める。帳簿にある摘要は変えない（同じ文字の変更は setText が先に通す）
  if (leadingFormulaSymbol(text) !== null) return 'leadingFormulaSymbol'
  if (usedTexts.includes(text)) return 'duplicateText'
  return null
}

function kanaRejection(kana: string): DescriptionEditRejection | null {
  return isKanaInput(kana) ? null : 'invalidKana'
}

function otherTexts(descriptions: readonly Description[], exceptId: string | null): string[] {
  return descriptions.filter((description) => description.id !== exceptId).map((description) => description.text)
}

function replaceDescription(descriptions: readonly Description[], target: Description, patch: Partial<Omit<Description, 'id'>>): DescriptionEditResult {
  return { ok: true, descriptions: descriptions.map((description) => (description === target ? { ...description, ...patch } : description)) }
}

function add(descriptions: readonly Description[], operation: Extract<DescriptionOperation, { type: 'add' }>, context: DescriptionEditContext): DescriptionEditResult {
  const rejection = textRejection(operation.text, otherTexts(descriptions, null)) ?? kanaRejection(operation.kana)
  if (rejection !== null) return reject(rejection)
  return { ok: true, descriptions: [...descriptions, { id: context.newId(), text: operation.text, kana: operation.kana }] }
}

function setText(descriptions: readonly Description[], operation: Extract<DescriptionOperation, { type: 'setText' }>): DescriptionEditResult {
  const target = findDescription(descriptions, operation.id)
  // 今と同じ文字は、決まりを見る前に通す（帳簿にある摘要は、今の決まりに合わなくても、変えずに確定できる）
  if (target.text === operation.text) return { ok: true, descriptions }
  const rejection = textRejection(operation.text, otherTexts(descriptions, target.id))
  if (rejection !== null) return reject(rejection)
  return replaceDescription(descriptions, target, { text: operation.text })
}

function setKana(descriptions: readonly Description[], operation: Extract<DescriptionOperation, { type: 'setKana' }>): DescriptionEditResult {
  const rejection = kanaRejection(operation.kana)
  if (rejection !== null) return reject(rejection)
  const target = findDescription(descriptions, operation.id)
  if (target.kana === operation.kana) return { ok: true, descriptions }
  return replaceDescription(descriptions, target, { kana: operation.kana })
}

function deleteDescription(descriptions: readonly Description[], operation: Extract<DescriptionOperation, { type: 'delete' }>): DescriptionEditResult {
  const target = findDescription(descriptions, operation.id)
  return { ok: true, descriptions: descriptions.filter((description) => description !== target) }
}

export function editDescriptions(descriptions: readonly Description[], operation: DescriptionOperation, context: DescriptionEditContext): DescriptionEditResult {
  switch (operation.type) {
    case 'add':
      return add(descriptions, operation, context)
    case 'setText':
      return setText(descriptions, operation)
    case 'setKana':
      return setKana(descriptions, operation)
    case 'delete':
      return deleteDescription(descriptions, operation)
  }
}
