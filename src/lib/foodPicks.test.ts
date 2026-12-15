import { describe, expect, it } from 'vitest'
import type { Food } from './api'
import { byQuotaFit, overQuotaAmounts, quotaOverage } from './foodPicks'
import type { Targets } from './formulas'

const food = (id: number, kcal: number, protein: number, fat: number, carb: number): Food => ({
  id, name: `f${id}`, vendor: null, kcal, protein, fat, carb, category: null, category_manual: false,
  verified: false, aliases: [],
})
const A = food(1, 200, 30, 5, 0)
const B = food(2, 310, 5, 1, 60)
const C = food(3, 100, 2, 3, 15)
const D = food(4, 10, 0, 0, 1)
/** 熱量吃得下、碳水與脂肪會超過目標 */
const E = food(5, 50, 0, 20, 100)

const T: Targets = { age: 30, bmr: null, tdee: null, formulaTdee: null, kcal: 2000, protein: 120, fat: 60, carb: 250 }
const EATEN = { kcal: 1700, protein: 100, fat: 50, carb: 200 }

describe('quotaOverage（v2.196 起只看熱量）', () => {
  it('2 份 A：kcal 1700+400=2100 超 100', () => {
    expect(quotaOverage(A, 2, EATEN, T)).toEqual({ kcal: 100 })
  })
  it('1 份 B：kcal 2010 超 10（碳水 260 也超過，但不算）', () => {
    expect(quotaOverage(B, 1, EATEN, T)).toEqual({ kcal: 10 })
  })
  it('E 脂肪 70、碳水 300 都超過目標，熱量 1750 沒超：沒有超過', () => {
    expect(quotaOverage(E, 1, EATEN, T)).toEqual({ kcal: 0 })
  })
})

describe('overQuotaAmounts', () => {
  const qtyOf = (f: Food) => (f.id === 1 ? 2 : 1)
  it('只收會超過熱量的品項；只超脂肪、碳水的不收', () => {
    const m = overQuotaAmounts([A, B, C, E], qtyOf, EATEN, T)
    expect([...m.keys()]).toEqual([1, 2])
    expect(m.get(1)).toEqual({ kcal: 100 })
    expect(m.get(2)).toEqual({ kcal: 10 })
    expect(m.has(5)).toBe(false)
  })
  it('用傳進來的份量算：A 改 1 份（kcal 1900）就吃得下', () => {
    expect(overQuotaAmounts([A], () => 1, EATEN, T).size).toBe(0)
  })
})

describe('byQuotaFit', () => {
  const amounts = overQuotaAmounts([A, B, C, D, E], (f) => (f.id === 1 ? 2 : 1), EATEN, T)
  it('吃得下的排前面，超過的依超出熱量由小到大（B 10 < A 100）', () => {
    expect(byQuotaFit([A, C, B], amounts).map((f) => f.id)).toEqual([3, 2, 1])
  })
  it('排序不因脂肪、碳水改變：E 只超脂肪、碳水，跟吃得下的一組、維持原本順序', () => {
    expect(byQuotaFit([A, E, C], amounts).map((f) => f.id)).toEqual([5, 3, 1])
  })
  it('同組內維持原本順序（穩定排序）', () => {
    expect(byQuotaFit([D, A, C], amounts).map((f) => f.id)).toEqual([4, 3, 1])
    expect(byQuotaFit([C, D], amounts).map((f) => f.id)).toEqual([3, 4])
  })
  it('不改動傳進來的陣列', () => {
    const list = [A, C, B]
    byQuotaFit(list, amounts)
    expect(list.map((f) => f.id)).toEqual([1, 3, 2])
  })
})
