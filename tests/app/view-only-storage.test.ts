import { expect, it } from 'vitest'
import { viewOnlyStorage } from '../../src/storage/viewOnlyStorage'
import { createTestStorage } from './support'

it('閲覧用の保存先では帳簿と設定を読めるが、作成、上書き、削除はできない', async () => {
  const original = createTestStorage()
  const folder = await original.createYearFolder('架空.keiricho')
  if (!folder) throw new Error('フォルダを作れません')
  await original.saveText(folder, '2025.json', '内容', 'd_aaaaaaaaaaaa')
  await original.writeSettings('設定')
  const reader = viewOnlyStorage(original)
  await expect(reader.saveText(folder, '2025.json', '変更', 'd_aaaaaaaaaaaa')).rejects.toThrow()
  await expect(reader.removeFile(folder, '2025.json')).rejects.toThrow()
  await expect(reader.removeYearFolder(folder)).rejects.toThrow()
  await expect(reader.createYearFolder('別の帳簿.keiricho')).rejects.toThrow()
  await expect(reader.writeSettings('変更')).rejects.toThrow()
  expect(await reader.readText(folder, '2025.json')).toBe('内容')
  expect(await reader.readSettings()).toBe('設定')
})
