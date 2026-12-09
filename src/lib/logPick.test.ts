/* 記一筆「先選好一個」（spec「記一筆：先選好一個」）：預選、同名放店家、常吃組合。 */
import { describe, expect, it } from 'vitest'
import type { Food } from './api'
import { mealCombos } from './helpPick'
import type { LogRecord } from './logFind'
import { effectivePick, LAST_COMBO, oftenCombo, preselect, vendorKeys } from './logPick'

const rows = [
  { key: 'a', added: true },
  { key: 'b', added: false },
  { key: 'c', added: false },
]

describe('預選', () => {
  it('框有字：第一個還沒加的（已加的跳過）', () => {
    expect(preselect({ boxEmpty: false, cartEmpty: false, rows, hasLastCombo: true })).toBe('b')
    expect(preselect({ boxEmpty: false, cartEmpty: true, rows: [{ key: 'x', added: false }], hasLastCombo: true })).toBe('x')
  })
  it('框有字、全都加了或沒結果：不預選', () => {
    expect(preselect({ boxEmpty: false, cartEmpty: false, rows: [{ key: 'a', added: true }], hasLastCombo: false })).toBeNull()
    expect(preselect({ boxEmpty: false, cartEmpty: true, rows: [], hasLastCombo: true })).toBeNull()
  })
  it('框空著、這一餐還沒加：有上次整組選整組，沒有選常吃第一名', () => {
    expect(preselect({ boxEmpty: true, cartEmpty: true, rows, hasLastCombo: true })).toBe(LAST_COMBO)
    expect(preselect({ boxEmpty: true, cartEmpty: true, rows: [{ key: 'b', added: false }], hasLastCombo: false })).toBe('b')
  })
  it('框空著、這一餐已經加了東西：不預選（按記下不能多記一樣沒選的）', () => {
    expect(preselect({ boxEmpty: true, cartEmpty: false, rows, hasLastCombo: true })).toBeNull()
    expect(preselect({ boxEmpty: true, cartEmpty: false, rows, hasLastCombo: false })).toBeNull()
  })
})

describe('選的那個', () => {
  it('自己點的還能選就用它，不能選（換了字、已加）就回預選', () => {
    expect(effectivePick('c', 'b', () => true)).toBe('c')
    expect(effectivePick('c', 'b', () => false)).toBe('b')
    expect(effectivePick(null, 'b', () => true)).toBe('b')
  })
})

describe('列上第二個資訊', () => {
  it('同名兩列以上、有店家的放店家；不同名或沒店家的放熱量', () => {
    const got = vendorKeys([
      { key: '1', name: '雞腿便當', vendor: '大華' },
      { key: '2', name: '雞腿便當', vendor: '池上' },
      { key: '3', name: '雞腿便當', vendor: null },
      { key: '4', name: '排骨便當', vendor: '大華' },
    ])
    expect([...got].sort()).toEqual(['1', '2'])
  })
})

describe('常吃組合', () => {
  const food = (id: number, name: string): Food => ({ id, name, vendor: null, kcal: 100, protein: 5, fat: 1, carb: 2, category: '早餐', aliases: [], category_manual: false, verified: true })
  const ALL = [food(1, '蛋餅'), food(2, '豆漿'), food(3, '飯糰'), food(4, '紅茶'), food(5, '吐司')]
  const foodOf = (id: number) => ALL.find((f) => f.id === id)
  const rec = (eaten_on: string, food_id: number): LogRecord => ({ eaten_on, meal: 'breakfast', food_id, qty: 1, mods: [], name: null, vendor: null })
  const day = (d: string, ...ids: number[]) => ids.map((id) => rec(d, id))
  const combos = mealCombos(
    [
      ...day('2026-12-08', 1, 2), // 上次＝蛋餅＋豆漿（也吃過 3 次，但它就是上次）
      ...day('2026-12-07', 3, 4),
      ...day('2026-12-06', 1, 2),
      ...day('2026-12-05', 5, 4),
      ...day('2026-12-04', 3, 4),
      ...day('2026-12-03', 5, 4),
      ...day('2026-12-02', 1, 2),
      ...day('2026-12-01', 5), // 一樣的不算組合
      ...day('2026-11-30', 5),
    ],
    'breakfast',
    '2026-12-09',
    foodOf,
  )
  it('跳過上次那一組，取次數最多的；同次數取最近的', () => {
    // 飯糰＋紅茶（12/07、12/04）與吐司＋紅茶（12/05、12/03）都 2 次：取最近吃的飯糰＋紅茶
    expect(oftenCombo(combos, [2, 1])?.key).toBe('3,4')
  })
  it('只吃過一次、只有一樣的不算；沒有就是 null', () => {
    const once = mealCombos([...day('2026-12-08', 1, 2), ...day('2026-12-07', 3, 4), ...day('2026-12-06', 5), ...day('2026-12-05', 5)], 'breakfast', '2026-12-09', foodOf)
    expect(oftenCombo(once, [1, 2])).toBeNull()
  })
  it('「兩樣以上」看食物：同一樣在兩家各記一次只算一樣', () => {
    const shop = (d: string, vendor: string): LogRecord => ({ ...rec(d, 2), vendor })
    const twoShops = mealCombos([shop('2026-12-08', '全家'), shop('2026-12-08', '7-11'), shop('2026-12-07', '全家'), shop('2026-12-07', '7-11')], 'breakfast', '2026-12-09', foodOf)
    expect(twoShops[0].rows).toHaveLength(2)
    expect(oftenCombo(twoShops, null)).toBeNull()
  })
  it('沒有上次整組時，最常吃的那組照樣可以是它', () => {
    expect(oftenCombo(combos, null)?.key).toBe('1,2')
  })
})
