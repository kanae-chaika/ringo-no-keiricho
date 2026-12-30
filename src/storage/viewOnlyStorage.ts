import type { LedgerStorage } from './types'

async function rejectWrite(): Promise<never> {
  throw new Error('閲覧のみの帳簿には書き込めません')
}

export function viewOnlyStorage(storage: LedgerStorage): LedgerStorage {
  return {
    ...storage,
    createYearFolder: rejectWrite,
    removeYearFolder: rejectWrite,
    removeFile: rejectWrite,
    saveText: rejectWrite,
    writeSettings: rejectWrite,
  }
}
