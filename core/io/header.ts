// どのファイルにもある項目（保存形式.md 2章）。
import { OFFICE_FILE_FORMAT, YEAR_FILE_FORMAT } from '../model'
import type { FileFormat } from '../model'
import type { FieldReader } from './checks'

const FORMAT_LABELS: Record<FileFormat, string> = {
  [OFFICE_FILE_FORMAT]: '事業所のファイル',
  [YEAR_FILE_FORMAT]: 'その年の帳簿のファイル',
}

// format が無い・違うときは、型の誤りではなくファイルの取り違えとして wrongFormat にする。
// 合っていれば true。
export function checkFormat(root: FieldReader, format: FileFormat): boolean {
  if (root.value.format === format) return true
  root.addIssue('wrongFormat', 'format', `${FORMAT_LABELS[format]}ではありません`)
  return false
}

export function validateHeader(root: FieldReader, format: FileFormat): void {
  checkFormat(root, format)
  root.integer('version', { min: 1 })
  root.integer('revision')
  root.dateTime('savedAt')
  root.string('savedBy')
}
