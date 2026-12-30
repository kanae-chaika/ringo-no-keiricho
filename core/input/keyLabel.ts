// 画面に出すキーの名前（要件定義.md 8章）。キーの名前は Mac の呼び方で持ち、Windows 版では Windows の呼び方に読み替えて出す。

export type KeyPlatform = 'mac' | 'windows'

// 先頭の修飾キーの、Windows での呼び方。⌃ + 数字はブックマークのキーで、Windows では Ctrl + Shift + 数字にする
const WINDOWS_MODIFIERS: Record<string, string> = {
  '⌘': 'Ctrl+',
  '⌥': 'Alt+',
  '⌃': 'Ctrl+Shift+',
}

// キーそのものの、Windows での呼び方
const WINDOWS_KEYS: Record<string, string> = {
  return: 'Enter',
}

export function shortcutKeyLabel(label: string, platform: KeyPlatform): string {
  if (platform === 'mac') return label
  const modifier = WINDOWS_MODIFIERS[label.charAt(0)]
  if (modifier !== undefined) return modifier + label.slice(1)
  return WINDOWS_KEYS[label] ?? label
}
