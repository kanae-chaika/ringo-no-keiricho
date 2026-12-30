import { expect } from 'vitest'
import type { FileIssue, FileIssueKind, IoResult } from '@core/io'

// 失敗の比べ方。説明の文言は画面の都合で変わるので、種類と場所だけを比べる。
export type IssueAt = { kind: FileIssueKind; path: string }

export function at(kind: FileIssueKind, path: string): IssueAt {
  return { kind, path }
}

export function kindsAndPaths(issues: readonly FileIssue[]): IssueAt[] {
  return issues.map(({ kind, path }) => ({ kind, path }))
}

export function expectOk<T>(result: IoResult<T>): T {
  if (!result.ok) {
    throw new Error(`成功のはずが失敗した: ${JSON.stringify(result.issues)}`)
  }
  return result.value
}

export function expectIssues<T>(result: IoResult<T>): FileIssue[] {
  expect(result.ok).toBe(false)
  if (result.ok) throw new Error('失敗のはずが成功した')
  return result.issues
}
