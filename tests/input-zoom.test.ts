import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ZOOM_PERCENT,
  ZOOM_PERCENT_MAX,
  ZOOM_PERCENT_MIN,
  ZOOM_PERCENT_STEP,
  canZoomIn,
  canZoomOut,
  isZoomPercent,
  nextZoomPercent,
  zoomFactor,
} from '@core/input'

// 表示の大きさ（要件定義.md 3章「表示の大きさ」）。80%から150%まで10%ずつ。100%で、ふつうの文字を14pxにする（CSS は13px基準）。

describe('表示の大きさの範囲', () => {
  it('80%から150%まで、10%ずつ。初めの値は100%', () => {
    expect([ZOOM_PERCENT_MIN, ZOOM_PERCENT_MAX, ZOOM_PERCENT_STEP, DEFAULT_ZOOM_PERCENT]).toEqual([80, 150, 10, 100])
  })
})

describe('次の大きさ', () => {
  it('拡大すると10%大きく、縮小すると10%小さくなる', () => {
    expect(nextZoomPercent(100, 'in')).toBe(110)
    expect(nextZoomPercent(100, 'out')).toBe(90)
  })

  it('100%に戻すと、どの大きさからでも100%になる', () => {
    expect(nextZoomPercent(80, 'reset')).toBe(100)
    expect(nextZoomPercent(150, 'reset')).toBe(100)
    expect(nextZoomPercent(100, 'reset')).toBe(100)
  })

  it('150%で拡大しても150%のまま、80%で縮小しても80%のまま（範囲の外へは出ない）', () => {
    expect(nextZoomPercent(150, 'in')).toBe(150)
    expect(nextZoomPercent(80, 'out')).toBe(80)
  })

  it('端の1つ手前からは、端まで動く', () => {
    expect(nextZoomPercent(140, 'in')).toBe(150)
    expect(nextZoomPercent(90, 'out')).toBe(80)
  })

  it('80%から拡大を続けると、10%ずつ150%まで進む', () => {
    const steps: number[] = []
    let current = 80
    for (let i = 0; i < 9; i += 1) {
      current = nextZoomPercent(current, 'in')
      steps.push(current)
    }
    expect(steps).toEqual([90, 100, 110, 120, 130, 140, 150, 150, 150])
  })
})

describe('拡大・縮小できるか', () => {
  it('150%では拡大できず、それより小さければ拡大できる', () => {
    expect(canZoomIn(150)).toBe(false)
    expect(canZoomIn(140)).toBe(true)
    expect(canZoomIn(80)).toBe(true)
  })

  it('80%では縮小できず、それより大きければ縮小できる', () => {
    expect(canZoomOut(80)).toBe(false)
    expect(canZoomOut(90)).toBe(true)
    expect(canZoomOut(150)).toBe(true)
  })
})

describe('webview に渡す倍率', () => {
  it('100%のとき、14÷13（13px基準の CSS で、ふつうの文字が14pxになる）', () => {
    expect(zoomFactor(100)).toBe(14 / 13)
    expect(13 * zoomFactor(100)).toBeCloseTo(14, 10)
  })

  it('ほかの大きさは、100%の倍率に割合を掛けたもの', () => {
    expect(zoomFactor(80)).toBeCloseTo(0.8 * (14 / 13), 10)
    expect(zoomFactor(110)).toBeCloseTo(1.1 * (14 / 13), 10)
    expect(zoomFactor(150)).toBeCloseTo(1.5 * (14 / 13), 10)
  })
})

describe('表示の大きさとして読める値', () => {
  it.each([80, 90, 100, 110, 120, 130, 140, 150])('%d は読める', (value) => {
    expect(isZoomPercent(value)).toBe(true)
  })

  it.each([
    ['範囲より小さい', 70],
    ['範囲より大きい', 160],
    ['10の倍数でない', 105],
    ['整数でない', 100.5],
    ['数でない（文字）', '100'],
    ['null', null],
    ['無い', undefined],
    ['NaN', Number.NaN],
  ])('%s値は読めない', (_label, value) => {
    expect(isZoomPercent(value)).toBe(false)
  })
})
