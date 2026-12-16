import { describe, expect, it } from 'vitest'
import { byKcal } from './mealRow'

describe('byKcal：一餐裡最主要的是熱量最高的', () => {
  it('比的是單份 × 份數，由高到低', () => {
    const rows = [{ id: 1, kcal: 300, qty: 1 }, { id: 2, kcal: '105', qty: '3' }, { id: 3, kcal: 0, qty: 2 }]
    expect(byKcal(rows).map((r) => r.id)).toEqual([2, 1, 3])
  })
  it('一樣高照原本順序，不改原陣列', () => {
    const rows = [{ id: 1, kcal: 100, qty: 1 }, { id: 2, kcal: 50, qty: 2 }]
    expect(byKcal(rows).map((r) => r.id)).toEqual([1, 2])
    expect(rows.map((r) => r.id)).toEqual([1, 2])
  })
})
