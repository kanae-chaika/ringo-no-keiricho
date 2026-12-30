// 表示の大きさ（要件定義.md 3章「表示の大きさ」）。80%から150%まで10%ずつ。初めの値は100%。

export const ZOOM_PERCENT_MIN = 80
export const ZOOM_PERCENT_MAX = 150
export const ZOOM_PERCENT_STEP = 10
export const DEFAULT_ZOOM_PERCENT = 100

// 拡大・縮小・100%に戻す
export type ZoomAction = 'in' | 'out' | 'reset'

// 画面の CSS は、ふつうの文字を13pxとして書いてある。100%のとき14pxにするため、webview の倍率は 14 ÷ 13 を基準にする
const BASE_FONT_PX = 13
const TARGET_FONT_PX = 14

// 表示の大きさとして読める値か（範囲の中の、10の倍数の整数）
export function isZoomPercent(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= ZOOM_PERCENT_MIN &&
    value <= ZOOM_PERCENT_MAX &&
    value % ZOOM_PERCENT_STEP === 0
  )
}

export function canZoomIn(percent: number): boolean {
  return percent < ZOOM_PERCENT_MAX
}

export function canZoomOut(percent: number): boolean {
  return percent > ZOOM_PERCENT_MIN
}

// 次の大きさ。範囲の外へは出さない（端で拡大・縮小しても、そのまま）
export function nextZoomPercent(current: number, action: ZoomAction): number {
  switch (action) {
    case 'in':
      return Math.min(current + ZOOM_PERCENT_STEP, ZOOM_PERCENT_MAX)
    case 'out':
      return Math.max(current - ZOOM_PERCENT_STEP, ZOOM_PERCENT_MIN)
    case 'reset':
      return DEFAULT_ZOOM_PERCENT
  }
}

// webview に渡す倍率
export function zoomFactor(percent: number): number {
  return (percent / 100) * (TARGET_FONT_PX / BASE_FONT_PX)
}
