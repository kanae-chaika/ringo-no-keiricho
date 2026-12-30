// 日時を、保存形式.md 2章の形（"2026-12-10T09:30:00+09:00"。この端末の時差付き）の文字列にする。
function pad(value: number): string {
  return String(value).padStart(2, '0')
}

export function formatDateTime(date: Date): string {
  // getTimezoneOffset は「UTC − 現地」の分なので、符号を逆にする。
  const offsetMinutes = -date.getTimezoneOffset()
  const sign = offsetMinutes >= 0 ? '+' : '-'
  const absolute = Math.abs(offsetMinutes)
  const datePart = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
  const timePart = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  return `${datePart}T${timePart}${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`
}
