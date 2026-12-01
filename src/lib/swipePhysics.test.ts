import { describe, expect, it } from 'vitest'
import { clampReleaseVelocity, pageSwipe, shouldOpenSwipe } from './swipePhysics'

describe('shouldOpenSwipe', () => {
  it('位移超過 24 才算開啟，剛好 24 不算', () => {
    expect(shouldOpenSwipe(-25, 0)).toBe(true)
    expect(shouldOpenSwipe(-24, 0)).toBe(false)
    expect(shouldOpenSwipe(-12, 0)).toBe(false)
  })

  it('速度超過 320 往左甩，只要有動就開', () => {
    expect(shouldOpenSwipe(-1, -321)).toBe(true)
    expect(shouldOpenSwipe(-1, -320)).toBe(false)
  })

  it('列沒動時速度再快都不開：那是縱向甩動的雜訊', () => {
    expect(shouldOpenSwipe(0, -1000)).toBe(false)
  })
})

describe('clampReleaseVelocity', () => {
  it('兩個方向都夾在 1500 內，範圍內不動', () => {
    expect(clampReleaseVelocity(-3000)).toBe(-1500)
    expect(clampReleaseVelocity(3000)).toBe(1500)
    expect(clampReleaseVelocity(-800)).toBe(-800)
  })
})

describe('pageSwipe（幫我想整張卡左右滑，v2.174）', () => {
  // 卡寬 353（393 寬扣左右 20）；中間那一個、兩邊都翻得到；從卡中間起手
  const base = { offset: 0, velocity: 0, idleMs: 0, width: 353, startX: 200, axis: 'x' as const, hasPrev: true, hasNext: true }
  it('往左滑過一半＝下一個、往右＝上一個；剛好一半不算', () => {
    expect(pageSwipe({ ...base, offset: -177 })).toBe('next')
    expect(pageSwipe({ ...base, offset: 177 })).toBe('prev')
    expect(pageSwipe({ ...base, offset: -176.5 })).toBe('stay')
    expect(pageSwipe({ ...base, offset: 120 })).toBe('stay')
  })
  it('甩得夠快（> 400 px/s、動超過 24）不必過半；只動一點點的抖動不算', () => {
    expect(pageSwipe({ ...base, offset: -60, velocity: -401 })).toBe('next')
    expect(pageSwipe({ ...base, offset: 60, velocity: 450 })).toBe('prev')
    expect(pageSwipe({ ...base, offset: -60, velocity: -400 })).toBe('stay')
    expect(pageSwipe({ ...base, offset: -24, velocity: -900 })).toBe('stay')
  })
  it('甩了又停住才放手（> 100ms）：那一甩不算，照位移判；100ms 內照算（review）', () => {
    expect(pageSwipe({ ...base, offset: -60, velocity: -900, idleMs: 101 })).toBe('stay')
    expect(pageSwipe({ ...base, offset: -60, velocity: -900, idleMs: 100 })).toBe('next')
    // 往回甩又停住：反悔不算，過半照翻
    expect(pageSwipe({ ...base, offset: -200, velocity: 900, idleMs: 150 })).toBe('next')
  })
  it('拖過一半又往回甩：反悔，不翻', () => {
    expect(pageSwipe({ ...base, offset: -200, velocity: 500 })).toBe('stay')
    expect(pageSwipe({ ...base, offset: -200, velocity: 300 })).toBe('next')
  })
  it('到頭／到底那一邊不翻，另一邊照翻', () => {
    expect(pageSwipe({ ...base, hasNext: false, offset: -300, velocity: -900 })).toBe('stay')
    expect(pageSwipe({ ...base, hasPrev: false, offset: 300 })).toBe('stay')
    expect(pageSwipe({ ...base, hasPrev: false, offset: -300 })).toBe('next')
  })
  it('畫面左緣 20px 內起手不認（iOS 返回手勢）；20 起算', () => {
    expect(pageSwipe({ ...base, startX: 19, offset: 300 })).toBe('stay')
    expect(pageSwipe({ ...base, startX: 20, offset: 300 })).toBe('prev')
  })
  it('方向鎖定成縱向或還沒鎖定：不翻（交給捲動與 sheet 下拉）', () => {
    expect(pageSwipe({ ...base, axis: 'y', offset: -300 })).toBe('stay')
    expect(pageSwipe({ ...base, axis: null, offset: -300 })).toBe('stay')
  })
})
